# Краудфандинг dApp — ПЗ №2, сценарій A

Три контракти на Solidity 0.8.24 (Hardhat + OpenZeppelin 5), тести, звіти про газ і покриття, скрипти розгортання (локально та Sepolia) і вебінтерфейс на чистому JS (ethers v6, MetaMask).

| Контракт | Призначення |
|---|---|
| `RewardToken` | ERC-20 «Crowd Reward» (CRW); карбує лише `Crowdfunding` |
| `AuthorRegistry` | реєстр авторів, заявки, ролі (адмін, модератор, автор, pauser, системні) |
| `Crowdfunding` | кампанії: ціль, дедлайн, внески, повернення, виплата автору, комісія, винагорода, пауза |

Вимоги, ролі, користувацькі сценарії та діаграми станів — у [`docs/REQUIREMENTS.md`](docs/REQUIREMENTS.md).

## Швидкий старт

```bash
npm install
cp .env.example .env           # лише для Sepolia; для локальної роботи не потрібен
npm test                       # усі тести
npm run coverage               # покриття + перевірка порогу 90 % (рядки і гілки)
npm run gas                    # звіт про газ -> reports/gas-report.txt
                               # + таблиця «до/після» -> reports/gas-optimization.md (створює тест GasComparison)
pip install slither-analyzer solc-select && solc-select install 0.8.24 && solc-select use 0.8.24
npm run slither                # статичний аналіз; розбір зауважень див. docs/SLITHER_TRIAGE.md
```

## Локальний запуск із вебінтерфейсом

```bash
npx hardhat node               # термінал 1: локальна мережа (chainId 31337), виводить 20 тестових акаунтів
npm run deploy:local           # термінал 2: розгортання + запис адрес у frontend/deployments.json
npm run serve                  # http://localhost:8080
```

У MetaMask додайте мережу `http://127.0.0.1:8545` (chainId 31337; сторінка запропонує сама) та імпортуйте
акаунти №0, №1, №2 з виводу `hardhat node` (це публічні тестові ключі, **лише для локальної мережі**).

**Демонстрація від імені різних акаунтів** (перемикайте акаунт у MetaMask, сторінка перезавантажується сама):

1. Акаунт №1: «Подати заявку» на автора.
2. Акаунт №0 (адмін, він же модератор і pauser): «Схвалити».
3. Акаунт №1: створити кампанію (ціль 1 ETH, тривалість 1 год).
4. Акаунт №2: внести 1 ETH.
5. Внизу сторінки (лише локально): «+1 год» — перемотати час. Будь-хто: «Підбити підсумок».
6. Акаунт №1: «Забрати кошти». Акаунт №2: «Отримати винагороду CRW».
7. Для сценарію провалу: ціль більша за внесок → після дедлайну «Повернути».

## Sepolia

1. У `.env` задайте `SEPOLIA_RPC_URL`, `PRIVATE_KEY` (окремий тестовий акаунт із тестовим ETH із крана) та `ETHERSCAN_API_KEY`.
2. `npm run deploy:sepolia` — адреси потраплять у `deployments/sepolia.json` та `frontend/deployments.json`.
3. `npm run verify:sepolia` — верифікація вихідного коду в Etherscan (посилання виводяться в консоль).
4. Вебінтерфейс сам визначає мережу за `chainId` і пропонує перемкнутися.

Параметри розгортання (`FEE_BPS`, `REWARD_PER_ETH`, `MODERATOR_ADDRESS`, `PAUSER_ADDRESS`) беруться зі змінних середовища; ключів у коді немає, `.env` у `.gitignore`.

## Безпека: атака на власний контракт (крок 4)

`contracts/vulnerable/VulnerableCrowdfunding.sol` — копія логіки `refund` із навмисною помилкою (ETH надсилається до обнулення внеску).
`contracts/vulnerable/ReentrancyAttacker.sol` — контракт-атакувальник. `test/Attack.test.ts` запускає **той самий сценарій** проти обох версій:
у вразливій атакувальник забирає 6 ETH (з них 5 ETH чужі), у `Crowdfunding` — транзакція відкочується (`TransferFailed`), кошти цілі.

## Газ: оптимізації (крок 6)

«До» — `contracts/gas/CrowdfundingBaseline.sol` (перша наївна ітерація), «після» — `Crowdfunding.sol`. Що змінено:

1. **Пакування структури** `Campaign`: `author+deadline+feeBps+state` в одному слоті, `goal+raised` у другому (було 6 окремих `uint256`-слотів).
2. **Без масиву вкладників у сховищі**: перший внесок більше не робить 2 зайві `SSTORE` (довжина + елемент); список вкладників відновлюється з події `Contributed`.
3. `string calldata` замість `memory`, custom errors замість `require` із рядками, кеш `raised` у локальній змінній.

`npm run gas` → у `reports/gas-optimization.md` з'явиться таблиця з реальними числами на вашій машині. Дві найдорожчі функції
уточніть за `reports/gas-report.txt` (очікувано `createCampaign` та `contribute`); якщо в вас найдорожчими виявляться інші, повторіть вправу для них.

## Покриття вимог

| Вимога | Де |
|---|---|
| 3 контракти через інтерфейси, ERC-20 | `contracts/`, `contracts/interfaces/` |
| ≥ 3 ролі | `AuthorRegistry` (адмін, модератор, автор, pauser + системні `CAMPAIGN_MANAGER`, `MINTER`) |
| struct + mapping, читання частинами | `getCampaigns(offset, limit)`, `getApplicants(offset, limit)` |
| Виплати «забирає сам» | `withdraw`, `refund`, `claimReward`, `withdrawFees` |
| Логіка за дедлайном / порогом | `contribute`/`finalize`/`cancelCampaign` (дедлайн), `raised >= goal` (поріг) |
| Події, custom errors, NatSpec | усі контракти |
| Аварійна зупинка | `pause`/`unpause` (блокує створення, внески, виплату автору; `refund` працює) |
| Вразлива версія + атакувальник + 2 тести | `contracts/vulnerable/`, `test/Attack.test.ts` |
| ≥ 25 тестів, керування часом, усі відмови | `test/*.test.ts` (понад 70 тестів, `time.increaseTo` / `setNextBlockTimestamp`) |
| Покриття ≥ 90 % | `npm run coverage` |
| Газ, ≥ 2 оптимізації | `test/GasComparison.test.ts`, `npm run gas` |
| Скрипт розгортання без ключів у коді | `scripts/deploy.ts`, `.env.example` |
| MetaMask, перевірка мережі, статуси транзакцій, події, зрозумілі помилки | `frontend/` |
| README, `.env.example` | цей файл |

### Додаткові завдання (виконано)

- **GitHub Actions**: тести + покриття + Slither на кожен коміт (`.github/workflows/ci.yml`) та публікація інтерфейсу на GitHub Pages (`pages.yml`).
- **Історія операцій в інтерфейсі**: блок «Історія подій» читає й розбирає логи контрактів (власного індексатора-сервісу немає).
