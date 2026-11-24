/**
 * Розгортання системи: AuthorRegistry + RewardToken + Crowdfunding, налаштування ролей.
 *
 * Параметри — лише зі змінних середовища (див. .env.example), ключів у коді немає:
 *   FEE_BPS            комісія платформи в б.п. (за замовчуванням 250 = 2.5 %)
 *   REWARD_PER_ETH     скільки CRW за 1 ETH внеску (за замовчуванням 1000)
 *   MODERATOR_ADDRESS  кому видати MODERATOR_ROLE (за замовчуванням — розгортальник)
 *   PAUSER_ADDRESS     кому видати PAUSER_ROLE (за замовчуванням — розгортальник)
 *
 * Результат: deployments/<мережа>.json та оновлений frontend/deployments.json (ключ — chainId).
 *
 * Запуск:
 *   npx hardhat node                                   (в окремому терміналі)
 *   npx hardhat run scripts/deploy.ts --network localhost
 *   npx hardhat run scripts/deploy.ts --network sepolia
 */
import { ethers, network } from "hardhat";
import fs from "fs";
import path from "path";

const ROLE = {
  MODERATOR: ethers.id("MODERATOR_ROLE"),
  PAUSER: ethers.id("PAUSER_ROLE"),
  CAMPAIGN_MANAGER: ethers.id("CAMPAIGN_MANAGER_ROLE"),
  MINTER: ethers.id("MINTER_ROLE"),
};

async function main() {
  const [deployer] = await ethers.getSigners();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);

  const feeBps = Number(process.env.FEE_BPS || 250);
  const rewardPerEth = ethers.parseUnits(process.env.REWARD_PER_ETH || "1000", 18);
  const moderator = process.env.MODERATOR_ADDRESS || deployer.address;
  const pauser = process.env.PAUSER_ADDRESS || deployer.address;

  console.log(`Мережа: ${network.name} (chainId ${chainId})`);
  console.log(`Розгортальник: ${deployer.address}`);
  console.log(`Параметри: feeBps=${feeBps}, rewardPerEth=${rewardPerEth}, moderator=${moderator}, pauser=${pauser}`);

  const registry = await (await ethers.getContractFactory("AuthorRegistry")).deploy(deployer.address);
  await registry.waitForDeployment();
  const token = await (await ethers.getContractFactory("RewardToken")).deploy(deployer.address);
  await token.waitForDeployment();
  const crowd = await (
    await ethers.getContractFactory("Crowdfunding")
  ).deploy(registry.target, token.target, feeBps, rewardPerEth);
  await crowd.waitForDeployment();

  // Налаштування ролей (кожна транзакція чекає підтвердження)
  await (await registry.grantRole(ROLE.CAMPAIGN_MANAGER, crowd.target)).wait();
  await (await token.grantRole(ROLE.MINTER, crowd.target)).wait();
  await (await registry.grantRole(ROLE.MODERATOR, moderator)).wait();
  await (await registry.grantRole(ROLE.PAUSER, pauser)).wait();

  const fromBlock = (await crowd.deploymentTransaction()?.wait())?.blockNumber ?? 0;
  const registryBlock = (await registry.deploymentTransaction()?.wait())?.blockNumber ?? fromBlock;

  const result = {
    network: network.name,
    chainId,
    deployer: deployer.address,
    fromBlock: Math.min(fromBlock, registryBlock),
    deployedAt: new Date().toISOString(),
    contracts: {
      AuthorRegistry: { address: registry.target as string, args: [deployer.address] },
      RewardToken: { address: token.target as string, args: [deployer.address] },
      Crowdfunding: {
        address: crowd.target as string,
        args: [registry.target as string, token.target as string, feeBps, rewardPerEth.toString()],
      },
    },
  };

  const root = path.join(__dirname, "..");
  fs.mkdirSync(path.join(root, "deployments"), { recursive: true });
  fs.writeFileSync(path.join(root, "deployments", `${network.name}.json`), JSON.stringify(result, null, 2));

  // Файл для вебінтерфейсу: ключ — chainId, щоб один фронтенд працював і локально, і в Sepolia
  const feFile = path.join(root, "frontend", "deployments.json");
  const fe = fs.existsSync(feFile) ? JSON.parse(fs.readFileSync(feFile, "utf8")) : {};
  fe[chainId] = {
    name: network.name,
    fromBlock: result.fromBlock,
    registry: registry.target,
    token: token.target,
    crowdfunding: crowd.target,
  };
  fs.writeFileSync(feFile, JSON.stringify(fe, null, 2));

  console.log("\nГотово:");
  console.log(`  AuthorRegistry: ${registry.target}`);
  console.log(`  RewardToken:    ${token.target}`);
  console.log(`  Crowdfunding:   ${crowd.target}`);
}

main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
