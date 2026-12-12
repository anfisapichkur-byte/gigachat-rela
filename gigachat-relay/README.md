# GigaChat Relay: Render Free

1. Распакуйте ZIP. Загрузите содержимое папки gigachat-relay в приватный репозиторий GitHub (Dockerfile в корне). Включите показ скрытых файлов: на Mac нажмите Cmd+Shift+точка. Не загружайте .env или ключи.
2. Render: New → Web Service → GitHub → ваш репозиторий → Docker → Free. Root Directory оставьте пустым, если Dockerfile в корне. Никаких платных опций, диска или карты. Если аккаунт требует карту, остановитесь.
3. Environment: GIGACHAT_AUTH_KEY без префикса Basic и независимый RELAY_SECRET (не менее 32 символов; можно создать командой openssl rand -hex 32). Храните их только на сервере. Health Check Path: /health. PORT задаёт Render, HTTPS предоставляет Render. Compose здесь не запускается.
4. Deploy. URL https://<имя>.onrender.com/health должен вернуть {"ok":true}. POST /v1/chat/completions без секрета должен вернуть 401. Это не проверяет GigaChat.
5. В серверном окружении Plot Twist задайте GIGACHAT_RELAY_URL (корневой HTTPS-адрес Render) и GIGACHAT_RELAY_SECRET (значение RELAY_SECRET). Не используйте NEXT_PUBLIC_. Проверьте один реальный запрос, предварительно проверив квоту GigaChat. Интеграция ещё не подтверждена.

Render Free засыпает после 15 минут простоя; первый запуск может занять около минуты. При ошибке TLS проверьте официальный корневой CA; при необходимости загрузите его как Secret File и укажите NODE_EXTRA_CA_CERTS=/etc/secrets/<имя файла>. Не отключайте TLS. Проверьте также доступ к OAuth по порту 9443.

VPS: существующий compose.yaml оставлен без изменений. Нужны .env по environment.example и официальный корневой CA в certs/russian_trusted_root_ca_pem.crt. Используйте docker compose up -d --build и обратный HTTPS-прокси к 127.0.0.1:8080.

https://render.com/docs/free · https://render.com/docs/web-services
