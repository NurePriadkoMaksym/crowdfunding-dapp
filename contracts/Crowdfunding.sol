// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {IAuthorRegistry} from "./interfaces/IAuthorRegistry.sol";
import {IRewardToken} from "./interfaces/IRewardToken.sol";

/// @title Crowdfunding
/// @notice Кампанії збору коштів у ETH: ціль, дедлайн, повернення внесків, якщо ціль не досягнуто,
///         і винагорода у токенах CRW для вкладників успішних кампаній.
/// @dev Усі виплати працюють за схемою "отримувач забирає сам" (pull): автор викликає withdraw,
///      вкладник викликає refund / claimReward, адмін викликає withdrawFees. Розсилок у циклах немає.
///
///      Діаграма станів кампанії:
///        Active --finalize (після дедлайну, raised >= goal)--> Successful --withdraw--> Paid
///        Active --finalize (після дедлайну, raised <  goal)--> Failed      (refund для вкладників)
///        Active --cancelCampaign (до дедлайну)---------------> Cancelled   (refund для вкладників)
contract Crowdfunding is ReentrancyGuard, Pausable {
    // ------------------------------------------------------------------ типи

    enum State {
        Active,
        Successful,
        Failed,
        Paid,
        Cancelled
    }

    // Упаковка: slot0 = author(20)+deadline(8)+feeBps(2)+state(1) = 31 байт; slot1 = goal(16)+raised(16).
    struct Campaign {
        address author;
        uint64 deadline;
        uint16 feeBps; // комісія зафіксована на момент створення кампанії
        State state;
        uint128 goal;
        uint128 raised;
        string title;
    }

    // -------------------------------------------------------------- константи

    uint256 public constant MIN_CONTRIBUTION = 0.001 ether;
    uint256 public constant MIN_DURATION = 1 hours;
    uint256 public constant MAX_DURATION = 90 days;
    uint256 public constant MAX_TITLE_LENGTH = 80;
    uint256 public constant MAX_PAGE_SIZE = 50;
    uint16 public constant MAX_FEE_BPS = 1_000; // 10 %
    uint256 private constant BPS = 10_000;

    // ------------------------------------------------------------------ стан

    /// @notice Реєстр авторів і ролей.
    IAuthorRegistry public immutable registry;
    /// @notice Токен винагород.
    IRewardToken public immutable rewardToken;
    /// @notice Скільки найменших одиниць CRW нараховується за 1 ETH внеску.
    uint256 public immutable rewardPerEth;

    /// @notice Поточна комісія платформи в базисних пунктах (для нових кампаній).
    uint16 public feeBps;
    /// @notice Накопичена комісія, яку адмін може забрати.
    uint256 public accruedFees;

    Campaign[] private _campaigns; // id кампанії = індекс у масиві

    /// @notice Внесок вкладника в кампанію (у wei). Обнуляється після повернення.
    mapping(uint256 => mapping(address => uint256)) public contributions;
    /// @notice Чи отримав вкладник винагороду за кампанію.
    mapping(uint256 => mapping(address => bool)) public rewardClaimed;

    // ------------------------------------------------------------------ події

    event CampaignCreated(uint256 indexed id, address indexed author, uint256 goal, uint64 deadline, string title);
    event Contributed(uint256 indexed id, address indexed backer, uint256 amount, uint256 totalRaised);
    event CampaignFinalized(uint256 indexed id, State state, uint256 totalRaised);
    event CampaignCancelled(uint256 indexed id, address indexed by);
    event FundsWithdrawn(uint256 indexed id, address indexed author, uint256 payout, uint256 fee);
    event Refunded(uint256 indexed id, address indexed backer, uint256 amount);
    event RewardClaimed(uint256 indexed id, address indexed backer, uint256 reward);
    event FeesWithdrawn(address indexed to, uint256 amount);
    event FeeChanged(uint16 oldFeeBps, uint16 newFeeBps);

    // ----------------------------------------------------------------- помилки

    error ZeroAddress();
    error InvalidRewardRate();
    error FeeTooHigh(uint16 feeBps);
    error NotAuthor(address account);
    error NotAdmin(address account);
    error NotPauser(address account);
    error NotAllowed(uint256 id, address account);
    error EmptyTitle();
    error TitleTooLong(uint256 length);
    error InvalidGoal(uint256 goal);
    error InvalidDuration(uint256 duration);
    error CampaignNotFound(uint256 id);
    error NotActive(uint256 id, State state);
    error CampaignEnded(uint256 id, uint64 deadline);
    error DeadlineNotReached(uint256 id, uint64 deadline);
    error ContributionTooSmall(uint256 sent, uint256 minimum);
    error NotSuccessful(uint256 id, State state);
    error NotCampaignAuthor(uint256 id, address account);
    error RefundNotAvailable(uint256 id, State state);
    error NothingToRefund(uint256 id, address account);
    error RewardNotAvailable(uint256 id, State state);
    error NothingToClaim(uint256 id, address account);
    error AlreadyClaimed(uint256 id, address account);
    error NoFees();
    error TransferFailed();

    // --------------------------------------------------------------- модифікатори

    modifier onlyAdmin() {
        if (!registry.isAdmin(msg.sender)) revert NotAdmin(msg.sender);
        _;
    }

    modifier onlyPauser() {
        if (!registry.isPauser(msg.sender)) revert NotPauser(msg.sender);
        _;
    }

    /// @param registry_ Адреса AuthorRegistry.
    /// @param rewardToken_ Адреса RewardToken (цьому контракту треба видати MINTER_ROLE).
    /// @param feeBps_ Початкова комісія в базисних пунктах (<= 1000).
    /// @param rewardPerEth_ Нагорода в найменших одиницях CRW за 1 ETH внеску.
    constructor(IAuthorRegistry registry_, IRewardToken rewardToken_, uint16 feeBps_, uint256 rewardPerEth_) {
        if (address(registry_) == address(0) || address(rewardToken_) == address(0)) revert ZeroAddress();
        if (feeBps_ > MAX_FEE_BPS) revert FeeTooHigh(feeBps_);
        if (rewardPerEth_ == 0) revert InvalidRewardRate();
        registry = registry_;
        rewardToken = rewardToken_;
        feeBps = feeBps_;
        rewardPerEth = rewardPerEth_;
    }

    // ------------------------------------------------------------ запис: кампанії

    /// @notice Створити кампанію. Лише схвалений автор; не працює на паузі.
    /// @param title Назва (1..80 байт).
    /// @param goal Ціль у wei (> 0).
    /// @param duration Тривалість у секундах (від 1 години до 90 днів).
    /// @return Ідентифікатор нової кампанії.
    function createCampaign(
        string calldata title,
        uint256 goal,
        uint256 duration
    ) external whenNotPaused returns (uint256) {
        if (!registry.isAuthor(msg.sender)) revert NotAuthor(msg.sender);
        uint256 len = bytes(title).length;
        if (len == 0) revert EmptyTitle();
        if (len > MAX_TITLE_LENGTH) revert TitleTooLong(len);
        if (goal == 0 || goal > type(uint128).max) revert InvalidGoal(goal);
        if (duration < MIN_DURATION || duration > MAX_DURATION) revert InvalidDuration(duration);

        uint64 deadline = uint64(block.timestamp + duration);
        uint256 id = _campaigns.length;
        _campaigns.push(
            Campaign({
                author: msg.sender,
                deadline: deadline,
                feeBps: feeBps,
                state: State.Active,
                goal: uint128(goal),
                raised: 0,
                title: title
            })
        );
        emit CampaignCreated(id, msg.sender, goal, deadline, title);
        registry.recordCampaign(msg.sender); // довірений власний контракт, виклик у кінці
        return id;
    }

    /// @notice Скасувати активну кампанію до дедлайну (автор або модератор). Вкладники зможуть повернути кошти.
    /// @param id Ідентифікатор кампанії.
    function cancelCampaign(uint256 id) external {
        Campaign storage c = _get(id);
        if (c.state != State.Active) revert NotActive(id, c.state);
        if (msg.sender != c.author && !registry.isModerator(msg.sender)) revert NotAllowed(id, msg.sender);
        if (block.timestamp >= c.deadline) revert CampaignEnded(id, c.deadline);

        c.state = State.Cancelled;
        emit CampaignCancelled(id, msg.sender);
    }

    /// @notice Підбити підсумок після дедлайну: Active -> Successful або Failed. Може викликати будь-хто.
    /// @param id Ідентифікатор кампанії.
    function finalize(uint256 id) external {
        Campaign storage c = _get(id);
        if (c.state != State.Active) revert NotActive(id, c.state);
        if (block.timestamp < c.deadline) revert DeadlineNotReached(id, c.deadline);

        uint128 raised = c.raised;
        State newState = raised >= c.goal ? State.Successful : State.Failed;
        c.state = newState;
        emit CampaignFinalized(id, newState, raised);
    }

    // ------------------------------------------------------------ запис: гроші

    /// @notice Зробити внесок в активну кампанію до її дедлайну. Не працює на паузі.
    /// @param id Ідентифікатор кампанії.
    function contribute(uint256 id) external payable whenNotPaused {
        Campaign storage c = _get(id);
        if (c.state != State.Active) revert NotActive(id, c.state);
        if (block.timestamp >= c.deadline) revert CampaignEnded(id, c.deadline);
        if (msg.value < MIN_CONTRIBUTION) revert ContributionTooSmall(msg.value, MIN_CONTRIBUTION);

        // msg.value не може перевищити 2^128 (весь запас ETH ~1.2e26), тому приведення безпечне
        uint128 newRaised = c.raised + uint128(msg.value);
        c.raised = newRaised;
        contributions[id][msg.sender] += msg.value;
        emit Contributed(id, msg.sender, msg.value, newRaised);
    }

    /// @notice Автор забирає зібрані кошти за мінусом комісії. Лише для Successful; не працює на паузі.
    /// @param id Ідентифікатор кампанії.
    function withdraw(uint256 id) external nonReentrant whenNotPaused {
        Campaign storage c = _get(id);
        if (c.state != State.Successful) revert NotSuccessful(id, c.state);
        if (msg.sender != c.author) revert NotCampaignAuthor(id, msg.sender);

        uint256 raised = c.raised;
        uint256 fee = (raised * c.feeBps) / BPS;
        uint256 payout = raised - fee;

        // перевірки -> зміна стану -> подія -> зовнішній виклик
        c.state = State.Paid;
        accruedFees += fee;
        emit FundsWithdrawn(id, msg.sender, payout, fee);

        (bool ok, ) = payable(msg.sender).call{value: payout}("");
        if (!ok) revert TransferFailed();
    }

    /// @notice Вкладник забирає свій внесок назад, якщо кампанія Failed або Cancelled.
    ///         Працює і на паузі: аварійна зупинка не має блокувати повернення чужих коштів.
    /// @param id Ідентифікатор кампанії.
    function refund(uint256 id) external nonReentrant {
        Campaign storage c = _get(id);
        State s = c.state;
        if (s != State.Failed && s != State.Cancelled) revert RefundNotAvailable(id, s);

        uint256 amount = contributions[id][msg.sender];
        if (amount == 0) revert NothingToRefund(id, msg.sender);

        // перевірки -> зміна стану (обнулення) -> подія -> зовнішній виклик
        contributions[id][msg.sender] = 0;
        emit Refunded(id, msg.sender, amount);

        (bool ok, ) = payable(msg.sender).call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @notice Вкладник забирає винагороду в CRW за успішну кампанію (Successful або Paid).
    /// @param id Ідентифікатор кампанії.
    function claimReward(uint256 id) external nonReentrant {
        Campaign storage c = _get(id);
        State s = c.state;
        if (s != State.Successful && s != State.Paid) revert RewardNotAvailable(id, s);

        uint256 amount = contributions[id][msg.sender];
        if (amount == 0) revert NothingToClaim(id, msg.sender);
        if (rewardClaimed[id][msg.sender]) revert AlreadyClaimed(id, msg.sender);

        rewardClaimed[id][msg.sender] = true;
        uint256 reward = (amount * rewardPerEth) / 1 ether;
        emit RewardClaimed(id, msg.sender, reward);
        rewardToken.mint(msg.sender, reward);
    }

    // ------------------------------------------------------------ адміністрування

    /// @notice Адмін забирає накопичену комісію платформи на вказану адресу.
    /// @param to Отримувач.
    function withdrawFees(address payable to) external nonReentrant onlyAdmin {
        if (to == address(0)) revert ZeroAddress();
        uint256 amount = accruedFees;
        if (amount == 0) revert NoFees();

        accruedFees = 0;
        emit FeesWithdrawn(to, amount);

        (bool ok, ) = to.call{value: amount}("");
        if (!ok) revert TransferFailed();
    }

    /// @notice Змінити комісію для майбутніх кампаній. Лише адмін.
    /// @param newFeeBps Нова комісія в базисних пунктах (<= 1000).
    function setFeeBps(uint16 newFeeBps) external onlyAdmin {
        if (newFeeBps > MAX_FEE_BPS) revert FeeTooHigh(newFeeBps);
        emit FeeChanged(feeBps, newFeeBps);
        feeBps = newFeeBps;
    }

    /// @notice Аварійна зупинка: блокує createCampaign, contribute і withdraw. Лише PAUSER_ROLE.
    function pause() external onlyPauser {
        _pause();
    }

    /// @notice Зняти аварійну зупинку. Лише PAUSER_ROLE.
    function unpause() external onlyPauser {
        _unpause();
    }

    // ---------------------------------------------------------------- читання

    /// @notice Кількість кампаній.
    function campaignCount() external view returns (uint256) {
        return _campaigns.length;
    }

    /// @notice Одна кампанія за id.
    /// @param id Ідентифікатор кампанії.
    function getCampaign(uint256 id) external view returns (Campaign memory) {
        return _get(id);
    }

    /// @notice Кампанії порціями (пагінація). Розмір порції обмежено MAX_PAGE_SIZE.
    /// @param offset Індекс першої кампанії.
    /// @param limit Скільки кампаній повернути.
    function getCampaigns(uint256 offset, uint256 limit) external view returns (Campaign[] memory page) {
        uint256 total = _campaigns.length;
        if (limit > MAX_PAGE_SIZE) limit = MAX_PAGE_SIZE;
        if (offset >= total) return new Campaign[](0);

        uint256 end = offset + limit;
        if (end > total) end = total;

        page = new Campaign[](end - offset);
        for (uint256 i = offset; i < end; ++i) {
            page[i - offset] = _campaigns[i];
        }
    }

    // ---------------------------------------------------------------- внутрішнє

    function _get(uint256 id) private view returns (Campaign storage c) {
        if (id >= _campaigns.length) revert CampaignNotFound(id);
        c = _campaigns[id];
    }
}
