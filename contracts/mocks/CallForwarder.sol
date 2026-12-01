// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title 
/// @notice 
contract CallForwarder {
    function execute(address target, bytes calldata data) external payable returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call{value: msg.value}(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret))
            }
        }
        return ret;
    }
}
