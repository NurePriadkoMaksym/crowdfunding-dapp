// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

// Ідентифікатори ролей. Єдине джерело правди про ролі — AuthorRegistry (та RewardToken для MINTER_ROLE).
bytes32 constant MODERATOR_ROLE = keccak256("MODERATOR_ROLE");
bytes32 constant AUTHOR_ROLE = keccak256("AUTHOR_ROLE");
bytes32 constant PAUSER_ROLE = keccak256("PAUSER_ROLE");
bytes32 constant CAMPAIGN_MANAGER_ROLE = keccak256("CAMPAIGN_MANAGER_ROLE");
bytes32 constant MINTER_ROLE = keccak256("MINTER_ROLE");
