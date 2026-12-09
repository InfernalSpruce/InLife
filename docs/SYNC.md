# Синхронизация и веб-доступ InLife

## Подключить Supabase

1. Откройте [Supabase](https://supabase.com/dashboard), войдите и нажмите **New project**. Создайте проект и дождитесь запуска.
2. В InLife откройте **Войти → Настроить синхронизацию → Таблицы** и нажмите **Скопировать скрипт**. В Supabase откройте **SQL Editor → New query**, вставьте скрипт и нажмите **Run**. Без InLife можно выполнить [SQL-файлы](../supabase/) по порядку, от первого до последнего. Для уже настроенного проекта пропустите установку с нуля.
3. В Supabase откройте **Authentication → Users → Add user → Create user**. Задайте почту и пароль для входа в InLife.
4. В Supabase нажмите **Connect** и скопируйте **Project URL**. В **Project Settings → API Keys** скопируйте **Publishable key** (`sb_publishable_…`). Используйте [публичный ключ](https://supabase.com/docs/guides/getting-started/api-keys). Секретный ключ, `service_role` и пароль PostgreSQL держите вне браузера и репозитория.
5. В InLife откройте **Войти → Подключить существующий проект**, введите адрес и ключ, затем войдите под созданным пользователем. На других устройствах используйте тот же проект и аккаунт. Если заметки были созданы офлайн, в списке пространств выберите **Скопировать заметки с устройства**.

## Открыть InLife в браузере через Vercel

1. [Откройте настройку Vercel](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2FInfernalSpruce%2FInLife&env=VITE_SUPABASE_URL%2CVITE_SUPABASE_PUBLISHABLE_KEY). Войдите и подключите GitHub. Vercel создаст копию репозитория в выбранном аккаунте. [Как работает Deploy Button](https://vercel.com/docs/deploy-button)
2. Введите адрес **того же** проекта в `VITE_SUPABASE_URL`, а публичный ключ в `VITE_SUPABASE_PUBLISHABLE_KEY`. Нажмите **Deploy**.
3. Адрес сайта появится в **Settings → Domains**. Там же можно проверить доступность другого адреса `*.vercel.app` или добавить купленный домен. Для своего домена внесите DNS-записи, которые покажет Vercel. [Подключение домена](https://vercel.com/docs/domains/working-with-domains/add-a-domain)
4. В Supabase откройте **Authentication → URL Configuration** и укажите конечный адрес сайта в **Site URL**.
5. Откройте сайт InLife, войдите с той же почтой и паролем и убедитесь, что заметки видны. Если сайт уже развёрнут и вы изменили переменные Vercel, запустите новый деплой.

После входа инструкцию можно снова открыть в InLife через значок синхронизации на верхней панели. Для размещения на своём сервере есть [отдельное руководство](SELF_HOSTING.md).
