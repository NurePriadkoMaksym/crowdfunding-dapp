// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title 
/// @notice
interface IAuthorRegistry {
    /// @notice
    function isAuthor(address account) external view returns (bool);

    /// @notice
    function isModerator(address account) external view returns (bool);

    /// @notice 
    function isPauser(address account) external view returns (bool);

    /// @notice
    function isAdmin(address account) external view returns (bool);

    /// @notice 
    function recordCampaign(address author) external;
}
