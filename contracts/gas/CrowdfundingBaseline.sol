// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IAuthorRegistry} from "../interfaces/IAuthorRegistry.sol";

/// @title CrowdfundingBaseline
/// @notice Перша, "наївна" ітерація двох найдорожчих функцій (createCampaign, contribute).
///         Зберігається лише як точка відліку "до" для таблиці оптимізацій (test/GasComparison.test.ts).
/// @dev Що тут НЕ оптимізовано (і що виправлено в Crowdfunding.sol):
///      1) кожне поле структури — окремий uint256 (7+ слотів замість 2 + рядок);
///      2) require із текстовими повідомленнями замість custom errors;
///      3) string memory замість string calldata;
///      4) масив вкладників backers[id] (2 додаткові SSTORE на першому внеску) замість події;
///      5) багаторазове читання campaigns[id] зі сховища замість локального кешу.
contract CrowdfundingBaseline {
    struct Campaign {
        address author;
        uint256 goal;
        uint256 raised;
        uint256 deadline;
        uint256 feeBps;
        uint256 state;
        string title;
    }

    IAuthorRegistry public registry;
    uint256 public feeBps;
    Campaign[] public campaigns;
    mapping(uint256 => address[]) public backers;
    mapping(uint256 => mapping(address => uint256)) public contributions;

    event CampaignCreated(uint256 indexed id, address indexed author, uint256 goal, uint256 deadline, string title);
    event Contributed(uint256 indexed id, address indexed backer, uint256 amount, uint256 totalRaised);

    constructor(IAuthorRegistry registry_, uint256 feeBps_) {
        registry = registry_;
        feeBps = feeBps_;
    }

    function createCampaign(string memory title, uint256 goal, uint256 duration) public returns (uint256) {
        require(registry.isAuthor(msg.sender), "not author");
        require(bytes(title).length > 0, "empty title");
        require(bytes(title).length <= 80, "title too long");
        require(goal > 0, "bad goal");
        require(duration >= 1 hours && duration <= 90 days, "bad duration");

        campaigns.push(Campaign(msg.sender, goal, 0, block.timestamp + duration, feeBps, 0, title));
        uint256 id = campaigns.length - 1;
        emit CampaignCreated(id, msg.sender, goal, block.timestamp + duration, title);
        registry.recordCampaign(msg.sender);
        return id;
    }

    function contribute(uint256 id) public payable {
        require(id < campaigns.length, "no campaign");
        require(campaigns[id].state == 0, "not active");
        require(block.timestamp < campaigns[id].deadline, "ended");
        require(msg.value >= 0.001 ether, "too small");

        if (contributions[id][msg.sender] == 0) {
            backers[id].push(msg.sender);
        }
        contributions[id][msg.sender] = contributions[id][msg.sender] + msg.value;
        campaigns[id].raised = campaigns[id].raised + msg.value;
        emit Contributed(id, msg.sender, msg.value, campaigns[id].raised);
    }
}
