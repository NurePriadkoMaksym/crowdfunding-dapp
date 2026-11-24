// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IAuthorRegistry} from "./interfaces/IAuthorRegistry.sol";
import {MODERATOR_ROLE, AUTHOR_ROLE, PAUSER_ROLE, CAMPAIGN_MANAGER_ROLE} from "./libraries/Roles.sol";

/// @title AuthorRegistry
/// @notice Реєстр авторів кампаній із рольовою моделлю.
/// @dev Ролі: DEFAULT_ADMIN_ROLE (адмін), MODERATOR_ROLE (схвалює авторів), AUTHOR_ROLE (створює кампанії),
///      PAUSER_ROLE (аварійна зупинка), CAMPAIGN_MANAGER_ROLE (системна роль контракту кампаній).
contract AuthorRegistry is AccessControl, IAuthorRegistry {
    // None -> Pending -> Approved -> Revoked; з Pending можна повернутися в None (відхилено).
    enum AuthorStatus {
        None,
        Pending,
        Approved,
        Revoked
    }

    // Профіль автора. Поля впаковано: status(1)+campaignsCreated(4)+appliedAt(8)+listed(1) = один слот.
    struct AuthorProfile {
        AuthorStatus status;
        uint32 campaignsCreated;
        uint64 appliedAt;
        bool listed;
        string name;
    }

    uint256 public constant MAX_NAME_LENGTH = 50;
    uint256 public constant MAX_PAGE_SIZE = 50;

    mapping(address => AuthorProfile) private _profiles;
    address[] private _applicants; // лише для читання сторінками, ніколи не обходиться у функціях запису

    event AuthorApplied(address indexed applicant, string name);
    event AuthorApproved(address indexed author, address indexed by);
    event AuthorRejected(address indexed applicant, address indexed by);
    event AuthorRevoked(address indexed author, address indexed by);
    event CampaignRecorded(address indexed author, uint32 totalCampaigns);

    error ZeroAddress();
    error AlreadyApplied(address account);
    error EmptyName();
    error NameTooLong(uint256 length);
    error NotPending(address account);
    error NotApproved(address account);

    /// @param admin Акаунт, що отримує DEFAULT_ADMIN_ROLE.
    constructor(address admin) {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    // ---------------------------------------------------------------- заявки

    /// @notice Подати заявку на статус автора.
    /// @param name Відображуване ім'я (1..50 байт).
    function applyAsAuthor(string calldata name) external {
        AuthorProfile storage p = _profiles[msg.sender];
        if (p.status != AuthorStatus.None) revert AlreadyApplied(msg.sender);
        uint256 len = bytes(name).length;
        if (len == 0) revert EmptyName();
        if (len > MAX_NAME_LENGTH) revert NameTooLong(len);

        p.status = AuthorStatus.Pending;
        p.appliedAt = uint64(block.timestamp);
        p.name = name;
        if (!p.listed) {
            p.listed = true;
            _applicants.push(msg.sender);
        }
        emit AuthorApplied(msg.sender, name);
    }

    /// @notice Схвалити заявку: видає AUTHOR_ROLE. Лише модератор.
    /// @param applicant Адреса заявника.
    function approveAuthor(address applicant) external onlyRole(MODERATOR_ROLE) {
        AuthorProfile storage p = _profiles[applicant];
        if (p.status != AuthorStatus.Pending) revert NotPending(applicant);
        p.status = AuthorStatus.Approved;
        _grantRole(AUTHOR_ROLE, applicant);
        emit AuthorApproved(applicant, msg.sender);
    }

    /// @notice Відхилити заявку (заявник зможе подати її знову). Лише модератор.
    /// @param applicant Адреса заявника.
    function rejectApplication(address applicant) external onlyRole(MODERATOR_ROLE) {
        AuthorProfile storage p = _profiles[applicant];
        if (p.status != AuthorStatus.Pending) revert NotPending(applicant);
        p.status = AuthorStatus.None;
        emit AuthorRejected(applicant, msg.sender);
    }

    /// @notice Позбавити автора права створювати кампанії. Лише модератор.
    /// @param author Адреса автора.
    function revokeAuthor(address author) external onlyRole(MODERATOR_ROLE) {
        AuthorProfile storage p = _profiles[author];
        if (p.status != AuthorStatus.Approved) revert NotApproved(author);
        p.status = AuthorStatus.Revoked;
        _revokeRole(AUTHOR_ROLE, author);
        emit AuthorRevoked(author, msg.sender);
    }

    /// @inheritdoc IAuthorRegistry
    function recordCampaign(address author) external onlyRole(CAMPAIGN_MANAGER_ROLE) {
        AuthorProfile storage p = _profiles[author];
        uint32 total = p.campaignsCreated + 1;
        p.campaignsCreated = total;
        emit CampaignRecorded(author, total);
    }

    // ---------------------------------------------------------------- читання

    /// @notice Профіль автора.
    /// @param account Адреса.
    function getProfile(address account) external view returns (AuthorProfile memory) {
        return _profiles[account];
    }

    /// @notice Кількість адрес, що коли-небудь подавали заявку.
    function totalApplicants() external view returns (uint256) {
        return _applicants.length;
    }

    /// @notice Заявники порціями (пагінація). Розмір порції обмежено MAX_PAGE_SIZE.
    /// @param offset Індекс першого запису.
    /// @param limit Скільки записів повернути.
    function getApplicants(
        uint256 offset,
        uint256 limit
    ) external view returns (address[] memory page, AuthorProfile[] memory profiles) {
        uint256 total = _applicants.length;
        if (limit > MAX_PAGE_SIZE) limit = MAX_PAGE_SIZE;
        if (offset >= total) return (new address[](0), new AuthorProfile[](0));

        uint256 end = offset + limit;
        if (end > total) end = total;

        page = new address[](end - offset);
        profiles = new AuthorProfile[](end - offset);
        for (uint256 i = offset; i < end; ++i) {
            address a = _applicants[i];
            page[i - offset] = a;
            profiles[i - offset] = _profiles[a];
        }
    }

    /// @inheritdoc IAuthorRegistry
    function isAuthor(address account) external view returns (bool) {
        return hasRole(AUTHOR_ROLE, account);
    }

    /// @inheritdoc IAuthorRegistry
    function isModerator(address account) external view returns (bool) {
        return hasRole(MODERATOR_ROLE, account);
    }

    /// @inheritdoc IAuthorRegistry
    function isPauser(address account) external view returns (bool) {
        return hasRole(PAUSER_ROLE, account);
    }

    /// @inheritdoc IAuthorRegistry
    function isAdmin(address account) external view returns (bool) {
        return hasRole(DEFAULT_ADMIN_ROLE, account);
    }
}
