# Slither: розбір зауважень

> Запуск: `pip install slither-analyzer solc-select && solc-select install 0.8.24 && solc-select use 0.8.24`,
> далі `npm run slither`. Нижче — **очікувані** зауваження для цього коду та позиція щодо кожного.
> Звіряйте з реальним виводом: деякі пункти можуть не з'явитися (тоді викресліть), можуть з'явитися інші (розберіть їх так само).
> Сам вивід збережіть у `reports/slither-report.txt` і додайте скріншот до звіту.

| Детектор | Де | Рішення | Пояснення |
|---|---|---|---|
| `low-level-calls` | `withdraw`, `refund`, `withdrawFees` | Не проблема | Свідомо використано `call{value}` замість `transfer` (2300 gas не вистачить контрактам-отримувачам). Результат перевіряється, при невдачі — `TransferFailed`. |
| `timestamp` | `contribute`, `finalize`, `cancelCampaign` | Не проблема | Дедлайни в годинах/днях; зсув `block.timestamp` на секунди валідатором не змінює бізнес-логіку. Межі (`<` / `>=`) не перетинаються. |
| `arbitrary-send-eth` | `withdrawFees`, `withdraw` | Не проблема | Адресат — або автор кампанії (`msg.sender == c.author`), або `to`, який задає адміністратор (`onlyAdmin`). Довільний користувач не може вказати отримувача. |
| `reentrancy-*` | `withdraw`, `refund`, `claimReward` | Не проблема / вже виправлено | Стан змінюється до зовнішнього виклику (CEI) і додатково стоїть `nonReentrant`. Подію емітимо до виклику. |
| `solc-version` | pragma `^0.8.24` | Можна виправити | За потреби зафіксувати `pragma solidity 0.8.24;`. |
| `naming-convention` | параметри `registry_`, `rewardToken_`, `feeBps_`... | Не проблема | Суфікс `_` — щоб не затіняти змінні стану. |
| `immutable-states` / `missing-zero-check` | конструктори | Виправлено | Адреси перевіряються на нуль; змінні — `immutable`. |
| `calls-loop` / `costly-loop` | `getCampaigns`, `getApplicants` | Не проблема | Це `view`-функції з обмеженням порції (`MAX_PAGE_SIZE = 50`), у функціях зміни стану циклів немає. |
