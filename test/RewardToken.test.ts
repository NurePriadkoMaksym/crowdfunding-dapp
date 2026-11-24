import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-network-helpers";
import { deployFixture, ROLE, ETH } from "./helpers";

describe("RewardToken", () => {
  it("має правильні назву та символ", async () => {
    const { token } = await loadFixture(deployFixture);
    expect(await token.name()).to.equal("Crowd Reward");
    expect(await token.symbol()).to.equal("CRW");
  });

  it("відхиляє нульову адресу адміна", async () => {
    const F = await ethers.getContractFactory("RewardToken");
    await expect(F.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(F, "ZeroAddress");
  });

  it("карбувати може лише MINTER_ROLE", async () => {
    const { token, stranger, owner } = await loadFixture(deployFixture);
    await expect(token.connect(stranger).mint(stranger.address, 1n))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(stranger.address, ROLE.MINTER);

    await token.grantRole(ROLE.MINTER, owner.address);
    await expect(token.mint(stranger.address, ETH("5"))).to.changeTokenBalance(token, stranger, ETH("5"));
  });

  it("власник може спалити власні токени", async () => {
    const { token, owner, stranger } = await loadFixture(deployFixture);
    await token.grantRole(ROLE.MINTER, owner.address);
    await token.mint(stranger.address, ETH("5"));
    await token.connect(stranger).burn(ETH("2"));
    expect(await token.balanceOf(stranger.address)).to.equal(ETH("3"));
    expect(await token.totalSupply()).to.equal(ETH("3"));
  });
});
