# «Gmail для B2B»: подключение и таймер

CRM подключает один ящик, `evoadmissions@gmail.com`, для раздела «Партнёры». Пока ключи не добавлены и администратор
не нажал «Подключить», ничего не читается и не отправляется.

- В базу попадают только письма, где отправитель или получатель дословно равен адресу партнёра. Остальную почту CRM не
  скачивает целиком и не сохраняет.
- Агент писем не читает и не отправляет. Письмо уходит только по нажатию человека.
- Код Google — только в `src/lib/integrations/gmail/`. Доступы: `gmail.readonly` и `gmail.compose`.

## Что делает владелец (один раз, денег не стоит)

1. Войти в Google под **evoadmissions@gmail.com** и открыть <https://console.cloud.google.com/auth/overview/personal>.
   Режим «Personal»: без проверки приложения Google, без предупреждения «непроверенное приложение», доступ не гаснет через
   7 дней. Войти через такое приложение может только этот же аккаунт, а сменить режим потом нельзя.
2. Название — `EVO CRM`, тип приложения — **Web application**.
3. Authorized redirect URI: `https://crm.evoadmissions.com/api/v3/b2b-gmail/callback`
4. Сохранить **Client ID** и **Client secret**. Secret показывают один раз. Не присылать их в чат, письмом или в GitHub.
5. Включить API: **APIs & Services → Library → Gmail API → Enable**.
6. Добавить на сервер три значения (в боевой env, как остальные секреты):

   ```text
   EVO_B2B_GMAIL_CLIENT_ID=<Client ID>
   EVO_B2B_GMAIL_CLIENT_SECRET=<Client secret>
   EVO_B2B_GMAIL_TOKEN_KEY=<новый ключ: openssl rand -base64 32>
   ```

   Все три или ни одного. Ключ шифрования ни с чем не совпадает; если его заменить, ящик придётся подключить заново.
7. После выпуска: CRM → **Настройки → Интеграции → Gmail для B2B → Подключить**, выбрать `evoadmissions@gmail.com` и
   отметить оба разрешения.

Доступ перестанет работать, если сменить пароль ящика, убрать приложение в настройках аккаунта Google или не
пользоваться им полгода. CRM покажет «Нужно подключить заново».

## Таймер синхронизации

`evo-b2b-gmail-sync.service` и `.timer` раз в пять минут запускают в контейнере приложения `node /app/b2b-gmail-sync.mjs`
(исходник — `scripts/maintenance/b2b-gmail-sync.mjs`). В журнале одна строка JSON из счётчиков и кодов, без адресов,
тем и текстов.

Установка — только с разрешения владельца, разовый шаг на сервере, в выпуск не входит:

```sh
sudo install -m 0644 deploy/b2b-gmail/evo-b2b-gmail-sync.service /etc/systemd/system/
sudo install -m 0644 deploy/b2b-gmail/evo-b2b-gmail-sync.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now evo-b2b-gmail-sync.timer
journalctl -u evo-b2b-gmail-sync.service -n 5 --no-pager
```

## Как остановить

- В CRM: **Отключить** — доступ отзывается, токен удаляется, синхронизация и отправка прекращаются. Уже сохранённые
  письма остаются в «Партнёрах».
- Таймер целиком: `sudo systemctl disable --now evo-b2b-gmail-sync.timer`.

## Чего не проверяли

На настоящем Google и настоящем ящике ничего не запускалось: проверки идут на поддельном сервере с выдуманными письмами.
