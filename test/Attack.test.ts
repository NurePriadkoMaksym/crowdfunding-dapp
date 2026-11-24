import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture, time } from "@nomicfoundation/hardhat-network-helpers";
import { deployFixture, newCampaign, ETH, DAY } from "./helpers";

/**
 * Крок 4 завдання: атака на власний контракт.
 *
 * Один і той самий сценарій (сума внесків, кампанія, що провалилась, контракт-атакувальник)
 * запускається проти двох цілей:
 *   1) VulnerableCrowdfunding  — refund() надсилає ETH до обнулення внеску  => атака вдається;
 *   2) Crowdfunding            — порядок "перевірки -> стан -> виклик" + nonReentrant => атака провалюється.
 *
 * Спільне: жертви внесли 5 ETH, атакувальник — 1 ETH, разом на контракті 6 ETH.
 */
async function prepare(target: any, id: bigint, stranger: any, backer1: any, backer2: any) {
  await target.connect(backer1).contribute(id, { value: ETH("3") }); // жертва 1
  await target.connect(backer2).contribute(id, { value: ETH("2") }); // жертва 2

  const attacker = await (await ethers.getContractFactory("ReentrancyAttacker"))
    .connect(stranger)
    .deploy(target.target, id);
  await attacker.fund({ value: ETH("1") }); // законний внесок атакувальника

  await time.increase(DAY + 1);
  await target.finalize(id); // ціль не досягнуто -> провал -> refund відкрито
  return attacker;
}

async function vulnerableFixture() {
  const f = await deployFixture();
  const target = await (await ethers.getContractFactory("VulnerableCrowdfunding")).deploy();
  await target.createCampaign(ETH("100"), DAY);
  const attacker = await prepare(target, 0n, f.stranger, f.backer1, f.backer2);
  return { ...f, target, attacker };
}

async function secureFixture() {
  const f = await deployFixture();
  const { id } = await newCampaign(f.crowd, f.author, ETH("100"), DAY);
  const attacker = await prepare(f.crowd, id, f.stranger, f.backer1, f.backer2);
  return { ...f, target: f.crowd, attacker, id };
}

describe("Атака повторного входу (reentrancy) на refund()", () => {
  it("ВРАЗЛИВА версія: атакувальник викрадає чужі кошти (6 ETH замість свого 1 ETH)", async () => {
    const { target, attacker, stranger } = await loadFixture(vulnerableFixture);
    expect(await ethers.provider.getBalance(target.target)).to.equal(ETH("6"));

    await attacker.connect(stranger).attack();

    expect(await ethers.provider.getBalance(target.target)).to.equal(0n); // контракт випотрошено
    expect(await ethers.provider.getBalance(attacker.target)).to.equal(ETH("6")); // 5 ETH — чужі
    expect(await attacker.reentries()).to.equal(5n);
    await expect(attacker.connect(stranger).loot()).to.changeEtherBalance(stranger, ETH("6"));
  });

  it("ПРАВИЛЬНА версія: той самий сценарій атаки відхиляється, кошти цілі", async () => {
    const { target, attacker, stranger, backer1, backer2 } = await loadFixture(secureFixture);
    expect(await ethers.provider.getBalance(target.target)).to.equal(ETH("6"));

    await expect(attacker.connect(stranger).attack()).to.be.revertedWithCustomError(target, "TransferFailed");

    expect(await ethers.provider.getBalance(target.target)).to.equal(ETH("6")); // нічого не пропало
    expect(await ethers.provider.getBalance(attacker.target)).to.equal(0n);
    expect(await attacker.reentries()).to.equal(0n); // стан відкотився разом із транзакцією
  });

  it("ПРАВИЛЬНА версія: після спроби атаки чесні вкладники все одно повертають свої гроші", async () => {
    const { target, id, backer1, backer2 } = await loadFixture(secureFixture);
    await expect(target.connect(backer1).refund(id)).to.changeEtherBalance(backer1, ETH("3"));
    await expect(target.connect(backer2).refund(id)).to.changeEtherBalance(backer2, ETH("2"));
  });
});
