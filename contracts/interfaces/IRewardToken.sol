// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IRewardToken
/// @notice Інтерфейс токена винагород, яким користується контракт кампаній.
interface IRewardToken {
    /// @notice Карбує токени. Доступно лише акаунтам з MINTER_ROLE.
    function mint(address to, uint256 amount) external;
}
