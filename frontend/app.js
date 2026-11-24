"use strict";
/* Вебінтерфейс краудфандингу. ethers v6 (UMD з CDN), без збірки.
   Порядок: підключення гаманця -> перевірка мережі -> читання стану -> транзакції зі статусами ->
   автооновлення за подіями -> зрозумілі повідомлення про помилки (розбір custom errors). */
const { ethers } = window;

const PAGE = 6;
const LOCAL_CHAIN_ID = 31337;
const STATE = ["Активна", "Успішна", "Провалена", "Виплачено", "Скасована"];

// ------------------------------------------------------------------ ABI (human-readable)
const CAMPAIGN_T = "tuple(address author,uint64 deadline,uint16 feeBps,uint8 state,uint128 goal,uint128 raised,string title)";
const PROFILE_T = "tuple(uint8 status,uint32 campaignsCreated,uint64 appliedAt,bool listed,string name)";

const CROWD_ERRORS = [
  "error ZeroAddress()", "error InvalidRewardRate()", "error FeeTooHigh(uint16 feeBps)",
  "error NotAuthor(address account)", "error NotAdmin(address account)", "error NotPauser(address account)",
  "error NotAllowed(uint256 id, address account)", "error EmptyTitle()", "error TitleTooLong(uint256 length)",
  "error InvalidGoal(uint256 goal)", "error InvalidDuration(uint256 duration)", "error CampaignNotFound(uint256 id)",
  "error NotActive(uint256 id, uint8 state)", "error CampaignEnded(uint256 id, uint64 deadline)",
  "error DeadlineNotReached(uint256 id, uint64 deadline)", "error ContributionTooSmall(uint256 sent, uint256 minimum)",
  "error NotSuccessful(uint256 id, uint8 state)", "error NotCampaignAuthor(uint256 id, address account)",
  "error RefundNotAvailable(uint256 id, uint8 state)", "error NothingToRefund(uint256 id, address account)",
  "error RewardNotAvailable(uint256 id, uint8 state)", "error NothingToClaim(uint256 id, address account)",
  "error AlreadyClaimed(uint256 id, address account)", "error NoFees()", "error TransferFailed()",
  "error EnforcedPause()", "error ExpectedPause()", "error ReentrancyGuardReentrantCall()",
];
const REGISTRY_ERRORS = [
  "error ZeroAddress()", "error AlreadyApplied(address account)", "error EmptyName()", "error NameTooLong(uint256 length)",
  "error NotPending(address account)", "error NotApproved(address account)",
  "error AccessControlUnauthorizedAccount(address account, bytes32 neededRole)",
];

const CROWD_ABI = [
  "function createCampaign(string title,uint256 goal,uint256 duration) returns (uint256)",
  "function cancelCampaign(uint256 id)", "function finalize(uint256 id)", "function contribute(uint256 id) payable",
  "function withdraw(uint256 id)", "function refund(uint256 id)", "function claimReward(uint256 id)",
  "function withdrawFees(address to)", "function setFeeBps(uint16 newFeeBps)", "function pause()", "function unpause()",
  "function paused() view returns (bool)", "function feeBps() view returns (uint16)",
  "function accruedFees() view returns (uint256)", "function MIN_CONTRIBUTION() view returns (uint256)",
  "function campaignCount() view returns (uint256)",
  `function getCampaigns(uint256 offset,uint256 limit) view returns (${CAMPAIGN_T}[])`,
  "function contributions(uint256,address) view returns (uint256)", "function rewardClaimed(uint256,address) view returns (bool)",
  "event CampaignCreated(uint256 indexed id,address indexed author,uint256 goal,uint64 deadline,string title)",
  "event Contributed(uint256 indexed id,address indexed backer,uint256 amount,uint256 totalRaised)",
  "event CampaignFinalized(uint256 indexed id,uint8 state,uint256 totalRaised)",
  "event CampaignCancelled(uint256 indexed id,address indexed by)",
  "event FundsWithdrawn(uint256 indexed id,address indexed author,uint256 payout,uint256 fee)",
  "event Refunded(uint256 indexed id,address indexed backer,uint256 amount)",
  "event RewardClaimed(uint256 indexed id,address indexed backer,uint256 reward)",
  "event FeesWithdrawn(address indexed to,uint256 amount)", "event FeeChanged(uint16 oldFeeBps,uint16 newFeeBps)",
  "event Paused(address account)", "event Unpaused(address account)",
  ...CROWD_ERRORS,
];
const REGISTRY_ABI = [
  "function applyAsAuthor(string name)", "function approveAuthor(address applicant)",
  "function rejectApplication(address applicant)",
  "function isAuthor(address) view returns (bool)", "function isModerator(address) view returns (bool)",
  "function isPauser(address) view returns (bool)", "function isAdmin(address) view returns (bool)",
  `function getProfile(address) view returns (${PROFILE_T})`, "function totalApplicants() view returns (uint256)",
  `function getApplicants(uint256 offset,uint256 limit) view returns (address[] page, ${PROFILE_T}[] profiles)`,
  "event AuthorApplied(address indexed applicant,string name)", "event AuthorApproved(address indexed author,address indexed by)",
  "event AuthorRejected(address indexed applicant,address indexed by)", "event AuthorRevoked(address indexed author,address indexed by)",
  "event CampaignRecorded(address indexed author,uint32 totalCampaigns)",
  "event RoleGranted(bytes32 indexed role,address indexed account,address indexed sender)",
  "event RoleRevoked(bytes32 indexed role,address indexed account,address indexed sender)",
  ...REGISTRY_ERRORS,
];
const TOKEN_ABI = ["function balanceOf(address) view returns (uint256)", "function symbol() view returns (string)"];

const crowdIface = new ethers.Interface(CROWD_ABI);
const registryIface = new ethers.Interface(REGISTRY_ABI);

// ----------------------------------------------------------- зрозумілі повідомлення про помилки
const short = (a) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const eth = (wei) => `${Number(ethers.formatEther(wei)).toLocaleString("uk-UA", { maximumFractionDigits: 4 })} ETH`;
const ERR = {
  NotAuthor: () => "Ви ще не схвалений автор. Подайте заявку й дочекайтеся рішення модератора.",
  NotAdmin: () => "Ця дія доступна лише адміністратору.",
  NotPauser: () => "Ця дія доступна лише акаунту з роллю PAUSER.",
  NotAllowed: () => "Скасувати кампанію може лише її автор або модератор.",
  EmptyTitle: () => "Введіть назву кампанії.",
  TitleTooLong: (a) => `Назва задовга (${a[0]} байт, максимум 80).`,
  InvalidGoal: () => "Ціль має бути більшою за нуль.",
  InvalidDuration: () => "Тривалість має бути від 1 години до 90 днів.",
  CampaignNotFound: (a) => `Кампанії №${a[0]} не існує.`,
  NotActive: (a) => `Кампанія вже не активна (стан: ${STATE[Number(a[1])]}).`,
  CampaignEnded: () => "Дедлайн кампанії минув — внески та скасування вже неможливі.",
  DeadlineNotReached: (a) => `Дедлайн ще не настав. Підбити підсумок можна після ${new Date(Number(a[1]) * 1000).toLocaleString("uk-UA")}.`,
  ContributionTooSmall: (a) => `Внесок замалий. Мінімум — ${eth(a[1])}.`,
  NotSuccessful: (a) => `Виплата можлива лише для успішної кампанії (зараз: ${STATE[Number(a[1])]}).`,
  NotCampaignAuthor: () => "Кошти може забрати лише автор цієї кампанії.",
  RefundNotAvailable: (a) => `Повернення можливе лише для проваленої або скасованої кампанії (зараз: ${STATE[Number(a[1])]}).`,
  NothingToRefund: () => "У вас немає внеску для повернення в цій кампанії (або ви його вже повернули).",
  RewardNotAvailable: (a) => `Винагорода нараховується лише за успішні кампанії (зараз: ${STATE[Number(a[1])]}).`,
  NothingToClaim: () => "Ви не робили внесків у цю кампанію.",
  AlreadyClaimed: () => "Винагороду за цю кампанію ви вже отримали.",
  NoFees: () => "Накопичених комісій поки немає.",
  TransferFailed: () => "Не вдалося надіслати ETH: отримувач відхилив платіж.",
  ZeroAddress: () => "Адреса не може бути нульовою.",
  FeeTooHigh: () => "Комісія не може перевищувати 10 % (1000 б.п.).",
  EnforcedPause: () => "Систему призупинено (аварійна зупинка): створення кампаній, внески та виплати авторам недоступні. Повернення коштів працює.",
  ExpectedPause: () => "Система не на паузі.",
  ReentrancyGuardReentrantCall: () => "Повторний вхід заблоковано.",
  AccessControlUnauthorizedAccount: () => "У вас немає потрібної ролі для цієї дії.",
  AlreadyApplied: () => "Заявку вже подано раніше.",
  EmptyName: () => "Введіть ім'я.",
  NameTooLong: () => "Ім'я задовге (максимум 50 байт).",
  NotPending: () => "Заявка не очікує розгляду.",
  NotApproved: () => "Цей акаунт не є схваленим автором.",
};
const friendly = (p) => (ERR[p.name] ? ERR[p.name](p.args) : `Контракт відхилив транзакцію (${p.name}).`);

function decodeError(err) {
  if (err?.code === "ACTION_REJECTED" || err?.code === 4001) return "Ви скасували підтвердження у MetaMask.";
  if (err?.code === "INSUFFICIENT_FUNDS") return "Недостатньо ETH на балансі для внеску та оплати газу.";
  const candidates = [err?.data, err?.error?.data, err?.info?.error?.data, err?.info?.error?.data?.data, err?.revert?.data]
    .filter((x) => typeof x === "string" && x.startsWith("0x"));
  for (const data of candidates) {
    for (const iface of [crowdIface, registryIface]) {
      try {
        const parsed = iface.parseError(data);
        if (parsed) return friendly(parsed);
      } catch { /* пробуємо наступний інтерфейс */ }
    }
  }
  if (err?.revert?.name) return friendly(err.revert);
  return err?.shortMessage || err?.reason || err?.message || "Невідома помилка";
}

// ------------------------------------------------------------------------------ утиліти UI
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let toastSeq = 0;
function toast(text, kind = "pending") {
  const id = `t${++toastSeq}`;
  const el = document.createElement("div");
  el.id = id; el.className = `toast ${kind === "pending" ? "" : kind}`; el.textContent = (kind === "pending" ? "⏳ " : "") + text;
  $("toasts").appendChild(el);
  if (kind !== "pending") setTimeout(() => el.remove(), 9000);
  return id;
}
function updateToast(id, text, kind) {
  const el = $(id); if (!el) return;
  el.className = `toast ${kind === "pending" ? "" : kind}`;
  el.textContent = (kind === "ok" ? "✔ " : kind === "err" ? "✖ " : "⏳ ") + text;
  if (kind !== "pending") setTimeout(() => el.remove(), 9000);
}
function banner(text, cls = "") {
  const b = $("banner"); b.className = `banner ${cls}`; b.textContent = text; b.hidden = !text;
}
function left(secs) {
  if (secs <= 0) return "завершено";
  const d = Math.floor(secs / 86400), h = Math.floor((secs % 86400) / 3600), m = Math.floor((secs % 3600) / 60);
  return d ? `${d} д ${h} год` : h ? `${h} год ${m} хв` : `${m} хв`;
}

// ---------------------------------------------------------------------------------- стан
const S = { shown: PAGE, busy: false, again: false };

async function main() {
  if (!window.ethereum) return banner("Не знайдено MetaMask. Встановіть розширення й оновіть сторінку.");
  window.ethereum.on("accountsChanged", () => location.reload());
  window.ethereum.on("chainChanged", () => location.reload());
  $("btnConnect").onclick = connect;
  document.body.addEventListener("click", onClick);
  const accounts = await window.ethereum.request({ method: "eth_accounts" });
  if (accounts.length) await connect(); else banner("Натисніть «Підключити MetaMask».");
}

async function connect() {
  try {
    await window.ethereum.request({ method: "eth_requestAccounts" });
    S.provider = new ethers.BrowserProvider(window.ethereum);
    S.signer = await S.provider.getSigner();
    S.account = await S.signer.getAddress();
    S.chainId = Number((await S.provider.getNetwork()).chainId);
    S.deployments = await fetch("deployments.json", { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
    S.dep = S.deployments[S.chainId];

    $("btnConnect").hidden = true;
    $("acctBadge").textContent = short(S.account);

    if (!S.dep) return showWrongNetwork();
    $("netBadge").textContent = `${S.dep.name} (${S.chainId})`; $("netBadge").className = "badge ok";
    banner("");

    S.registry = new ethers.Contract(S.dep.registry, REGISTRY_ABI, S.signer);
    S.token = new ethers.Contract(S.dep.token, TOKEN_ABI, S.signer);
    S.crowd = new ethers.Contract(S.dep.crowdfunding, CROWD_ABI, S.signer);
    $("app").hidden = false;
    $("devTools").hidden = S.chainId !== LOCAL_CHAIN_ID;
    await subscribe();
    await refreshAll();
  } catch (e) {
    banner(`Не вдалося підключитися: ${decodeError(e)}`);
  }
}

function showWrongNetwork() {
  $("netBadge").textContent = `невідома мережа (${S.chainId})`; $("netBadge").className = "badge bad";
  const b = $("banner"); b.className = "banner"; b.hidden = false; b.textContent = "";
  const known = Object.entries(S.deployments);
  b.append(known.length ? "Контракти не розгорнуто в цій мережі. Перемкніться на: " : "Немає розгорнутих контрактів (frontend/deployments.json порожній). Спершу виконайте deploy. ");
  for (const [id, d] of known) {
    const btn = document.createElement("button"); btn.textContent = `${d.name} (${id})`; btn.className = "secondary";
    btn.onclick = () => switchNetwork(Number(id)); b.append(btn, " ");
  }
}

async function switchNetwork(chainId) {
  const hex = "0x" + chainId.toString(16);
  try {
    await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
  } catch (e) {
    if (e?.code === 4902 && chainId === LOCAL_CHAIN_ID) {
      await window.ethereum.request({ method: "wallet_addEthereumChain", params: [{
        chainId: hex, chainName: "Hardhat Local", rpcUrls: ["http://127.0.0.1:8545"],
        nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 } }] });
    } else banner(`Не вдалося перемкнути мережу: ${decodeError(e)}`);
  }
}

// ------------------------------------------------------------- події контрактів -> автооновлення
let refreshTimer;
async function subscribe() {
  S.provider.removeAllListeners();

  const startBlock = await S.provider.getBlockNumber();

  for (const [addr, iface] of [
    [S.dep.crowdfunding, crowdIface],
    [S.dep.registry, registryIface]
  ]) {
    S.provider.on({ address: addr }, (log) => {
      if (log.blockNumber <= startBlock) return;

      let name = "подія";

      try {
        name = iface.parseLog(log)?.name ?? name;
      } catch {
        // Невідома подія
      }

      toast(`Подія в контракті: ${name}`, "ok");

      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(refreshAll, 400);
    });
  }
}

// ---------------------------------------------------------------------------- читання стану
async function refreshAll() {
  if (S.busy) { S.again = true; return; }
  S.busy = true;
  try {
    do { S.again = false; await loadState(); render(); loadHistory(); } while (S.again);
  } catch (e) {
    console.error(e); toast(`Не вдалося оновити стан: ${decodeError(e)}`, "err");
  } finally { S.busy = false; }
}

async function loadState() {
  const me = S.account;
  const [block, paused, feeBps, fees, minC, total, profile, isMod, isPauser, isAdmin, tokBal, tokSym] = await Promise.all([
    S.provider.getBlock("latest"), S.crowd.paused(), S.crowd.feeBps(), S.crowd.accruedFees(), S.crowd.MIN_CONTRIBUTION(),
    S.crowd.campaignCount(), S.registry.getProfile(me), S.registry.isModerator(me), S.registry.isPauser(me),
    S.registry.isAdmin(me), S.token.balanceOf(me), S.token.symbol(),
  ]);
  Object.assign(S, { now: block.timestamp, paused, feeBps: Number(feeBps), fees, minC, profile, isMod, isPauser, isAdmin, tokBal, tokSym });
  S.isAuthor = Number(profile.status) === 2;
  S.total = Number(total);

  // кампанії: беремо останні S.shown, порціями по 50 (ліміт функції getCampaigns)
  const start = Math.max(0, S.total - S.shown);
  const rows = [];
  for (let off = start; off < S.total; off += 50) {
    const page = await S.crowd.getCampaigns(off, Math.min(50, S.total - off));
    page.forEach((c, i) => rows.push({ id: off + i, c }));
  }
  S.camps = await Promise.all(rows.map(async ({ id, c }) => ({
    id, author: c.author, deadline: Number(c.deadline), state: Number(c.state), goal: c.goal, raised: c.raised, title: c.title,
    mine: await S.crowd.contributions(id, me), claimed: await S.crowd.rewardClaimed(id, me),
  })));

  // заявки для модератора (читаємо порціями по 50)
  S.pending = [];
  if (isMod) {
    const n = Number(await S.registry.totalApplicants());
    for (let off = 0; off < n; off += 50) {
      const [addrs, profs] = await S.registry.getApplicants(off, 50);
      addrs.forEach((a, i) => { if (Number(profs[i].status) === 1) S.pending.push({ addr: a, name: profs[i].name }); });
    }
  }
}

// ------------------------------------------------------------------------------- відображення
function render() {
  $("tokBadge").textContent = `${Number(ethers.formatUnits(S.tokBal, 18)).toLocaleString("uk-UA", { maximumFractionDigits: 2 })} ${S.tokSym}`;
  banner(S.paused ? "⛔ Аварійна зупинка: створення кампаній, внески та виплати авторам призупинено. Повернення коштів працює." : "", "paused");

  // --- панель автора
  const st = Number(S.profile.status);
  let a = `<h3>Мій профіль автора</h3><p class="muted">Кампаній створено: ${S.profile.campaignsCreated}</p>`;
  if (st === 0) a += `<div class="row"><input id="inName" placeholder="Ваше ім'я" maxlength="50"><button data-act="apply">Подати заявку</button></div>`;
  else if (st === 1) a += `<p>⏳ Заявку «${esc(S.profile.name)}» подано, очікуйте рішення модератора.</p>`;
  else if (st === 3) a += `<p>🚫 Статус автора відкликано модератором.</p>`;
  else a += `<p>✅ Ви — автор «${esc(S.profile.name)}».</p>
    <div class="row"><input id="cTitle" placeholder="Назва кампанії" maxlength="80"></div>
    <div class="row"><input id="cGoal" placeholder="Ціль, ETH" size="9" inputmode="decimal"><input id="cHours" placeholder="Тривалість, год" size="12" inputmode="numeric"></div>
    <div class="row"><button data-act="create">Створити кампанію</button></div>`;
  $("panelAuthor").innerHTML = a;

  // --- службова панель
  const roles = [S.isAdmin && "адмін", S.isMod && "модератор", S.isPauser && "пауза", S.isAuthor && "автор"].filter(Boolean);
  let p = `<h3>Ролі: ${roles.length ? roles.join(", ") : "звичайний вкладник"}</h3>`;
  if (S.isMod) {
    p += `<b>Заявки авторів (${S.pending.length})</b>`;
    p += S.pending.length ? S.pending.map((x) => `<div class="row"><span>${esc(x.name)} <code>${short(x.addr)}</code></span>
      <button data-act="approve" data-addr="${x.addr}">Схвалити</button>
      <button class="secondary" data-act="reject" data-addr="${x.addr}">Відхилити</button></div>`).join("") : `<p class="muted">Немає заявок.</p>`;
  }
  if (S.isPauser) p += `<div class="row"><button class="${S.paused ? "" : "danger"}" data-act="${S.paused ? "unpause" : "pause"}">${S.paused ? "Зняти паузу" : "⛔ Аварійна зупинка"}</button></div>`;
  if (S.isAdmin) p += `<div class="row"><span>Комісія: ${S.feeBps / 100} % · накопичено ${eth(S.fees)}</span>
      <button data-act="fees">Забрати комісію собі</button></div>
      <div class="row"><input id="inFee" placeholder="Нова комісія, б.п." size="14" inputmode="numeric"><button class="secondary" data-act="setfee">Змінити</button></div>`;
  if (!S.isMod && !S.isPauser && !S.isAdmin) p += `<p class="muted">Службових функцій для цього акаунта немає. Перемкніть акаунт у MetaMask, щоб побачити панель модератора чи адміна.</p>`;
  $("panelStaff").innerHTML = p;

  // --- кампанії (новіші зверху)
  $("campaigns").innerHTML = S.camps.length ? [...S.camps].reverse().map(campCard).join("") : `<p class="muted">Кампаній ще немає.</p>`;
  $("btnMore").hidden = S.shown >= S.total; $("btnMore").dataset.act = "more";
}

function campCard(c) {
  const ended = S.now >= c.deadline;
  let label = STATE[c.state], cls = `s${c.state}`;
  if (c.state === 0 && ended) { label = "Дедлайн минув — потрібно підбити підсумок"; cls = "sw"; }
  const pct = c.goal > 0n ? Math.min(100, Number((c.raised * 100n) / c.goal)) : 0;
  const isOwner = c.author.toLowerCase() === S.account.toLowerCase();
  const btn = (act, text, extra = "") => `<button data-act="${act}" data-id="${c.id}" ${extra}>${text}</button>`;
  const acts = [];
  if (c.state === 0 && !ended) {
    acts.push(`<input id="amt-${c.id}" placeholder="ETH" size="7" inputmode="decimal">${btn("contribute", "Внести")}`);
    if (isOwner || S.isMod) acts.push(btn("cancel", "Скасувати", 'class="secondary"'));
  }
  if (c.state === 0 && ended) acts.push(btn("finalize", "Підбити підсумок"));
  if (c.state === 1 && isOwner) acts.push(btn("withdraw", "Забрати кошти"));
  if ((c.state === 1 || c.state === 3) && c.mine > 0n && !c.claimed) acts.push(btn("claim", "Отримати винагороду CRW"));
  if ((c.state === 2 || c.state === 4) && c.mine > 0n) acts.push(btn("refund", `Повернути ${eth(c.mine)}`));
  return `<div class="card">
    <div class="camp-head"><b>#${c.id} · ${esc(c.title)}</b><span class="state ${cls}">${label}</span></div>
    <div class="muted">Автор ${short(c.author)}${isOwner ? " (ви)" : ""} · ${c.state === 0 && !ended ? "залишилось " + left(c.deadline - S.now) : "дедлайн " + new Date(c.deadline * 1000).toLocaleString("uk-UA")}</div>
    <div class="bar"><i style="width:${pct}%"></i></div>
    <div>${eth(c.raised)} із ${eth(c.goal)} (${pct} %)${c.mine > 0n ? ` · ваш внесок: ${eth(c.mine)}` : ""}${c.claimed ? " · винагороду отримано" : ""}</div>
    <div class="row">${acts.join(" ")}</div></div>`;
}

// ----------------------------------------------------------------------------- історія подій
async function loadHistory() {
  const ul = $("history");
  try {
    const logs = (await Promise.all([S.dep.crowdfunding, S.dep.registry].map((address) =>
      S.provider.getLogs({ address, fromBlock: S.dep.fromBlock, toBlock: "latest" })))).flat()
      .sort((x, y) => x.blockNumber - y.blockNumber || x.index - y.index).slice(-15).reverse();
    // Значення різних подій мають різні одиниці: ETH, CRW, час, стан, відсотки.
    const fmtArg = (event, i, v) => {
      if (typeof v === "bigint") {
        if (event === "RewardClaimed" && i === 2) { // reward у CRW (18 десяткових)
          return `${Number(ethers.formatUnits(v, 18)).toLocaleString("uk-UA", { maximumFractionDigits: 2 })} CRW`;
        }
        if (event === "CampaignCreated" && i === 3) return new Date(Number(v) * 1000).toLocaleString("uk-UA");
        if (event === "CampaignFinalized" && i === 1) return STATE[Number(v)] ?? v.toString();
        if (event === "FeeChanged" && (i === 0 || i === 1)) return `${Number(v) / 100} %`;
        return v > 10n ** 12n ? eth(v) : v.toString();
      }
      return typeof v === "string" && v.startsWith("0x") ? short(v) : String(v);
    };
    ul.innerHTML = logs.map((l) => {
      let p = null;
      for (const i of [crowdIface, registryIface]) { try { p = i.parseLog(l); if (p) break; } catch { /* ... */ } }
      return `<li>блок ${l.blockNumber}: <b>${esc(p ? p.name : "?")}</b> ${p ? esc(p.args.map((v, i) => fmtArg(p.name, i, v)).join(", ")) : ""}</li>`;
    }).join("") || `<li class="muted">Подій ще немає.</li>`;
  } catch (e) {
    ul.innerHTML = `<li class="muted">Не вдалося прочитати історію: ${esc(decodeError(e))}</li>`;
  }
}

// ----------------------------------------------------------------------------- транзакції
/** Виконує транзакцію зі статусами "очікує -> підтверджено / помилка". Спершу — пробний виклик (staticCall),
 *  щоб користувач побачив зрозумілу причину відмови ще до підпису, а не шістнадцятковий код. */
async function sendTx(label, contract, method, args = [], overrides = {}) {
  const tid = toast(`${label}: перевіряю…`);
  try {
    await contract[method].staticCall(...args, overrides);
    const tx = await contract[method](...args, overrides);
    updateToast(tid, `${label}: очікує підтвердження (${short(tx.hash)})`, "pending");
    await tx.wait();
    updateToast(tid, `${label}: підтверджено`, "ok");
    await refreshAll();
  } catch (e) {
    console.error(e);
    updateToast(tid, `${label}: ${decodeError(e)}`, "err");
  }
}

function parseEth(id, what) {
  try {
    const v = ethers.parseEther(($(id)?.value || "").trim().replace(",", "."));
    if (v <= 0n) throw new Error();
    return v;
  } catch { toast(`Введіть коректну суму (${what}).`, "err"); return null; }
}

async function onClick(ev) {
  const t = ev.target.closest("[data-act],[data-warp]");
  if (!t || t.disabled) return;
  const id = t.dataset.id !== undefined ? BigInt(t.dataset.id) : null;
  switch (t.dataset.act) {
    case "apply": return sendTx("Заявка на статус автора", S.registry, "applyAsAuthor", [$("inName").value.trim()]);
    case "approve": return sendTx("Схвалення автора", S.registry, "approveAuthor", [t.dataset.addr]);
    case "reject": return sendTx("Відхилення заявки", S.registry, "rejectApplication", [t.dataset.addr]);
    case "create": {
      const goal = parseEth("cGoal", "ціль"); const hours = Number($("cHours").value);
      if (goal === null) return;
      if (!Number.isFinite(hours) || hours <= 0) return toast("Введіть тривалість у годинах.", "err");
      return sendTx("Створення кампанії", S.crowd, "createCampaign", [$("cTitle").value.trim(), goal, BigInt(Math.round(hours * 3600))]);
    }
    case "contribute": { const v = parseEth(`amt-${id}`, "внесок"); if (v === null) return; return sendTx(`Внесок у #${id}`, S.crowd, "contribute", [id], { value: v }); }
    case "finalize": return sendTx(`Підсумок #${id}`, S.crowd, "finalize", [id]);
    case "cancel": return sendTx(`Скасування #${id}`, S.crowd, "cancelCampaign", [id]);
    case "withdraw": return sendTx(`Виплата автору #${id}`, S.crowd, "withdraw", [id]);
    case "refund": return sendTx(`Повернення з #${id}`, S.crowd, "refund", [id]);
    case "claim": return sendTx(`Винагорода за #${id}`, S.crowd, "claimReward", [id]);
    case "pause": return sendTx("Аварійна зупинка", S.crowd, "pause");
    case "unpause": return sendTx("Зняття паузи", S.crowd, "unpause");
    case "fees": return sendTx("Виведення комісії", S.crowd, "withdrawFees", [S.account]);
    case "setfee": return sendTx("Зміна комісії", S.crowd, "setFeeBps", [Number($("inFee").value)]);
    case "more": S.shown += PAGE; return refreshAll();
  }
  if (t.dataset.warp) { // перемотування часу локальної мережі (напряму в RPC, не через MetaMask)
    const rpc = new ethers.JsonRpcProvider("http://127.0.0.1:8545");
    await rpc.send("evm_increaseTime", [Number(t.dataset.warp)]); await rpc.send("evm_mine", []);
    toast("Час перемотано", "ok"); setTimeout(refreshAll, 500);
  }
}

main();
