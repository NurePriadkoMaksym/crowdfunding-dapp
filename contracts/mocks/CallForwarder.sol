// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title CallForwarder
/// @notice ТЕСТОВИЙ контракт: пересилає довільні виклики, але НЕ має receive()/fallback(),
///         тож будь-яка спроба надіслати йому ETH відхиляється. Потрібен, щоб перевірити гілки TransferFailed.
contract CallForwarder {
    function execute(address target, bytes calldata data) external payable returns (bytes memory) {
        (bool ok, bytes memory ret) = target.call{value: msg.value}(data);
        if (!ok) {
            assembly {
                revert(add(ret, 32), mload(ret)) // прокидаємо оригінальну помилку
            }
        }
        return ret;
    }
}
