// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title VulnerableCrowdfunding
/// @notice НАВЧАЛЬНИЙ ВРАЗЛИВИЙ КОНТРАКТ. Не розгортати нікуди, окрім локальної тестової мережі.
/// @dev Скорочена копія логіки Crowdfunding.refund із навмисною помилкою: гроші надсилаються ДО того,
///      як внесок обнулено (порушено порядок "перевірки -> зміна стану -> зовнішній виклик").
///      Сигнатури contribute(uint256) і refund(uint256) збігаються з Crowdfunding, тому той самий
///      контракт-атакувальник і той самий сценарій тесту можна запустити проти обох версій.
contract VulnerableCrowdfunding {
    struct Campaign {
        uint256 goal;
        uint256 raised;
        uint256 deadline;
        bool finalized;
        bool success;
    }

    Campaign[] public campaigns;
    mapping(uint256 => mapping(address => uint256)) public contributions;

    function createCampaign(uint256 goal, uint256 duration) external returns (uint256 id) {
        id = campaigns.length;
        campaigns.push(Campaign(goal, 0, block.timestamp + duration, false, false));
    }

    function contribute(uint256 id) external payable {
        Campaign storage c = campaigns[id];
        require(!c.finalized && block.timestamp < c.deadline, "closed");
        require(msg.value > 0, "zero");
        c.raised += msg.value;
        contributions[id][msg.sender] += msg.value;
    }

    function finalize(uint256 id) external {
        Campaign storage c = campaigns[id];
        require(!c.finalized && block.timestamp >= c.deadline, "not ready");
        c.finalized = true;
        c.success = c.raised >= c.goal;
    }

    /// @dev ВРАЗЛИВІСТЬ (reentrancy): зовнішній виклик виконується до обнулення contributions.
    function refund(uint256 id) external {
        Campaign storage c = campaigns[id];
        require(c.finalized && !c.success, "no refund");
        uint256 amount = contributions[id][msg.sender];
        require(amount > 0, "nothing");

        (bool ok, ) = msg.sender.call{value: amount}(""); // <-- зовнішній виклик ПЕРЕД зміною стану
        require(ok, "transfer failed");

        contributions[id][msg.sender] = 0; // <-- занадто пізно
    }
}
