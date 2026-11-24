// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {IRewardToken} from "./interfaces/IRewardToken.sol";
import {MINTER_ROLE} from "./libraries/Roles.sol";

/// @title RewardToken (CRW)
/// @notice ERC-20 токен винагород для вкладників успішних кампаній.
/// @dev Карбувати може лише контракт Crowdfunding (MINTER_ROLE). Ліміту емісії немає: токен винагород
///      не має грошової вартості в межах цієї роботи.
contract RewardToken is ERC20, ERC20Burnable, AccessControl, IRewardToken {
    /// @notice Адміністратор не може бути нульовою адресою.
    error ZeroAddress();

    /// @param admin Акаунт, що отримує DEFAULT_ADMIN_ROLE (видає MINTER_ROLE).
    constructor(address admin) ERC20("Crowd Reward", "CRW") {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    /// @inheritdoc IRewardToken
    function mint(address to, uint256 amount) external onlyRole(MINTER_ROLE) {
        _mint(to, amount);
    }
}
