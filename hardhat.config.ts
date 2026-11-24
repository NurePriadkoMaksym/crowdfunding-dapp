import "dotenv/config";
import { HardhatUserConfig } from "hardhat/config";
import "@nomicfoundation/hardhat-toolbox";

// Усі секрети беруться лише зі змінних середовища (.env), у коді їх немає.
const { SEPOLIA_RPC_URL, PRIVATE_KEY, ETHERSCAN_API_KEY, REPORT_GAS } = process.env;

const config: HardhatUserConfig = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: "cancun",
    },
  },
  networks: {
    hardhat: {},
    localhost: { url: "http://127.0.0.1:8545" },
    // Мережу Sepolia додаємо лише коли задано RPC та ключ
    ...(SEPOLIA_RPC_URL && PRIVATE_KEY
      ? { sepolia: { url: SEPOLIA_RPC_URL, accounts: [PRIVATE_KEY] } }
      : {}),
  },
  etherscan: { apiKey: ETHERSCAN_API_KEY || "" },
  gasReporter: {
    enabled: REPORT_GAS === "true",
    outputFile: REPORT_GAS === "true" ? "reports/gas-report.txt" : undefined,
    noColors: true,
    excludeContracts: ["CrowdfundingBaseline", "VulnerableCrowdfunding", "ReentrancyAttacker", "CallForwarder"],
  },
};

export default config;
