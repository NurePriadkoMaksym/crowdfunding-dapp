// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title IAuthorRegistry
/// @notice Інтерфейс реєстру авторів, яким користується контракт кампаній.
interface IAuthorRegistry {
    /// @notice Чи має акаунт право створювати кампанії.
    function isAuthor(address account) external view returns (bool);

    /// @notice Чи є акаунт модератором.
    function isModerator(address account) external view returns (bool);

    /// @notice Чи може акаунт ставити систему на паузу.
    function isPauser(address account) external view returns (bool);

    /// @notice Чи є акаунт адміністратором.
    function isAdmin(address account) external view returns (bool);

    /// @notice Збільшує лічильник кампаній автора. Викликається лише контрактом кампаній.
    function recordCampaign(address author) external;
}
