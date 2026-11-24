import { ethers } from "hardhat";
import { time } from "@nomicfoundation/hardhat-network-helpers";

export const ETH = (v: string) => ethers.parseEther(v);
export const HOUR = 3600;
export const DAY = 24 * HOUR;

export const FEE_BPS = 250n; // 2.5 %
export const REWARD_PER_ETH = ethers.parseUnits("1000", 18); // 1000 CRW за 1 ETH

// Відповідає enum State у Crowdfunding.sol
export const S = { Active: 0n, Successful: 1n, Failed: 2n, Paid: 3n, Cancelled: 4n };
// Відповідає enum AuthorStatus у AuthorRegistry.sol
export const AS = { None: 0n, Pending: 1n, Approved: 2n, Revoked: 3n };

export const ROLE = {
  ADMIN: ethers.ZeroHash, // DEFAULT_ADMIN_ROLE
  MODERATOR: ethers.id("MODERATOR_ROLE"),
  AUTHOR: ethers.id("AUTHOR_ROLE"),
  PAUSER: ethers.id("PAUSER_ROLE"),
  CAMPAIGN_MANAGER: ethers.id("CAMPAIGN_MANAGER_ROLE"),
  MINTER: ethers.id("MINTER_ROLE"),
};

/** Розгортає всю систему, налаштовує ролі, схвалює одного автора (author). */
export async function deployFixture() {
  const [owner, moderator, pauser, author, author2, backer1, backer2, stranger] = await ethers.getSigners();

  const registry = await (await ethers.getContractFactory("AuthorRegistry")).deploy(owner.address);
  const token = await (await ethers.getContractFactory("RewardToken")).deploy(owner.address);
  const crowd = await (
    await ethers.getContractFactory("Crowdfunding")
  ).deploy(registry.target, token.target, FEE_BPS, REWARD_PER_ETH);

  await registry.grantRole(ROLE.MODERATOR, moderator.address);
  await registry.grantRole(ROLE.PAUSER, pauser.address);
  await registry.grantRole(ROLE.CAMPAIGN_MANAGER, crowd.target);
  await token.grantRole(ROLE.MINTER, crowd.target);

  await registry.connect(author).applyAsAuthor("Alice");
  await registry.connect(moderator).approveAuthor(author.address);

  return { owner, moderator, pauser, author, author2, backer1, backer2, stranger, registry, token, crowd };
}

/** Створює кампанію від імені автора й повертає її id та дедлайн. */
export async function newCampaign(crowd: any, author: any, goal = ETH("10"), duration = 7 * DAY) {
  await crowd.connect(author).createCampaign("Eco Project", goal, duration);
  const id: bigint = (await crowd.campaignCount()) - 1n;
  const c = await crowd.getCampaign(id);
  return { id, deadline: c.deadline as bigint };
}

/** Доводить кампанію до стану Successful (збір 10 ETH від двох вкладників при цілі 10 ETH). */
export async function successfulCampaign(f: Awaited<ReturnType<typeof deployFixture>>) {
  const { id, deadline } = await newCampaign(f.crowd, f.author);
  await f.crowd.connect(f.backer1).contribute(id, { value: ETH("6") });
  await f.crowd.connect(f.backer2).contribute(id, { value: ETH("4") });
  await time.increaseTo(deadline);
  await f.crowd.finalize(id);
  return id;
}

/** Доводить кампанію до стану Failed (збір 3 ETH при цілі 10 ETH). */
export async function failedCampaign(f: Awaited<ReturnType<typeof deployFixture>>) {
  const { id, deadline } = await newCampaign(f.crowd, f.author);
  await f.crowd.connect(f.backer1).contribute(id, { value: ETH("2") });
  await f.crowd.connect(f.backer2).contribute(id, { value: ETH("1") });
  await time.increaseTo(deadline);
  await f.crowd.finalize(id);
  return id;
}
