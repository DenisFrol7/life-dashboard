# Приватный HTTPS через AmneziaWG

Адрес приложения — `https://172.29.172.1`. HTTPS обслуживает контейнер Nginx, а Basic Auth защищает интерфейс, манифест, ресурсы и все API-запросы. Backend и PostgreSQL доступны только в сетях Docker. Обычный `compose.prod.yaml` сохраняет HTTP на loopback для локальной разработки.

## 1. Диагностика VPS

Выполните диагностику из Windows с выключенным VPN. Оставьте существующую SSH-сессию открытой. Для проверки VPN используйте Android. Если нужно переключить VPN на Windows, сначала обеспечьте отдельную административную сессию или доступ через консоль провайдера.

В существующей SSH-сессии можно выполнить следующие команды перед установкой файлов или правил. Они читают состояние системы.

```bash
ip -br addr
ip -4 route show table all
ip -6 route show table all
sysctl net.ipv4.ip_forward net.ipv6.conf.all.forwarding
sudo ss -lntup
sudo docker network ls
sudo docker inspect --format '{{.HostConfig.NetworkMode}} {{json .NetworkSettings.Networks}}' amnezia-awg2
sudo docker exec amnezia-awg2 ip -4 addr show dev awg0
sudo docker exec amnezia-awg2 ip -4 route get 172.29.172.1
sudo iptables-save
sudo ip6tables-save
sudo nft list ruleset
```

Если сценарии уже скопированы на VPS, вместо этого можно выполнить `sudo bash scripts/production/vpn-diagnostics.sh`. Он также проверяет параметры firewall в конфигурации Docker. Со смартфона через VPN откройте `http://172.29.172.1:18080` во время короткого захвата SYN на хосте. Даже без слушающего HTTP-сервера входящий SYN позволит увидеть адрес источника.

```bash
sudo timeout 30 tcpdump -ni amn0 -s 96 -c 6 \
  'dst host 172.29.172.1 and tcp dst port 18080 and tcp[tcpflags] & tcp-syn != 0'
```

На обследованном VPS Docker использует backend iptables, а `iptables` работает через `nf_tables`. Захват на `amn0` показал источник `172.29.172.2` после SNAT. При проверке первого запуска подтвердите, что тот же путь используется на 443.

- `LDASH-VPN-FWD` в начале `DOCKER-USER` пропускает к HTTPS-мосту DNAT-трафик с `amn0` от `172.29.172.2` с исходным назначением `172.29.172.1:443/TCP`. Остальные входящие пакеты к этому опубликованному адресу и новые прямые соединения к мостам приложения блокируются. Внутренние соединения и ответы на исходящие подключения backend сохраняются.
- `LDASH-VPN-IN` в начале IPv4 `INPUT` ограничивает тот же адрес и порт для пути через Docker userland-proxy. Все остальные назначения обрабатываются существующими правилами. Доступ с самого VPS к контейнерам остаётся в пределах доверия к администраторам хоста и Docker.
- Мосты `br-life-app` и `br-life-db` принадлежат одному HTTPS-проекту на хосте. Сеть БД внутренняя и использует режим `isolated`. На обеих сетях IPv6 выключен, а `LDASH-VPN6-FWD` в IPv6 `FORWARD` дополнительно блокирует внешний маршрут к ним. Публикуется только указанный IPv4-порт.

`vpn-firewall check` проверяет порядок, содержимое и отсутствие дублирующих переходов. `apply` меняет только собственные цепочки и переходы через транзакции `iptables-restore --noflush` и `ip6tables-restore --noflush`. `vpn-disable` блокирует повторный запуск, останавливает HTTPS и вызывает удаление этих цепочек. Политики и правила остальных служб сохраняются.

## 2. Создание CA на локальном компьютере

Откройте Ubuntu WSL и перейдите в каталог Life Dashboard. Создайте CA в каталоге Linux пользователя вне репозитория. OpenSSL запросит парольную фразу для шифрования приватного ключа.

```bash
bash scripts/production/tls.sh create-ca "$HOME/life-dashboard-ca"
```

`ca.key` храните только на локальном компьютере и в зашифрованной резервной копии на отдельном носителе. Парольную фразу сохраните отдельно. `ca.crt` и `ca.cer` — публичный сертификат в PEM и DER. Запишите его SHA-256 отпечаток, который вывела команда. Корень действует 5 лет, а серверные сертификаты — 180 дней. Серверный TLS-каталог и файл учётных данных создаются отдельно от репозитория и от обычных резервных копий приложения.

Соберите тестовый релиз по [production-инструкции](production.md). В Docker-образы включаются только конфигурация Nginx и сценарий запуска. Ключи и файл Basic Auth подключаются при запуске.

## 3. Выпуск первого серверного сертификата

Для первого прогона используйте production-проект с пустой БД и тестовыми данными. Пользовательский ZIP на этом этапе не восстанавливайте. Если позже потребуется переключить уже запущенный HTTP-проект на HTTPS, сначала остановите и удалите контейнеры и сети именно этого Compose-проекта через `down` без `--volumes`. Это сохранит его данные и позволит Docker пересоздать сети приложения с параметрами HTTPS-профиля.

На VPS перенесите файлы из [production-инструкции](production.md) и дополнительно `compose.vpn.yaml`, `.env.vpn.example`, `scripts/production/tls.sh`, `scripts/production/vpn-firewall.sh` и четыре unit-файла `life-dashboard-vpn.*` и `life-dashboard-tls-expiry.*` из `docker/systemd`. Загрузите готовый релиз штатным `production.sh load`. Создайте серверный ключ и запрос на подпись на VPS.

```bash
cd /opt/life-dashboard
sudo bash scripts/production/tls.sh server-request /etc/life-dashboard/tls first
umask 077
sudo cat /etc/life-dashboard/tls/releases/first/server.csr > "$HOME/life-dashboard-first.csr"
```

На компьютере с выключенным VPN скопируйте только CSR и подпишите его локальным CA. `vps` в примерах — ваш SSH-адрес или псевдоним.

```bash
scp vps:life-dashboard-first.csr "$HOME/life-dashboard-first.csr"
bash scripts/production/tls.sh issue "$HOME/life-dashboard-ca" \
  "$HOME/life-dashboard-first.csr" "$HOME/life-dashboard-first.crt"
scp "$HOME/life-dashboard-first.crt" "$HOME/life-dashboard-ca/ca.crt" vps:
```

Сценарий подписи явно задаёт `IP:172.29.172.1` в SAN и назначение `serverAuth`. На VPS разместите публичные сертификаты и активируйте комплект после проверки адреса, цепочки и соответствия ключа.

```bash
sudo install -m 0644 "$HOME/ca.crt" /etc/life-dashboard/tls/ca.crt
sudo install -m 0644 "$HOME/life-dashboard-first.crt" /etc/life-dashboard/tls/releases/first/server.crt
sudo bash scripts/production/tls.sh activate /etc/life-dashboard/tls first /etc/life-dashboard/tls/ca.crt
```

## 4. Basic Auth и запуск HTTPS

С выключенным VPN на Windows оставьте SSH-сессию открытой. На VPS из `/opt/life-dashboard` установите и проверьте фильтр до запуска HTTPS.

```bash
sudo install -d -o root -g root -m 0755 /etc/life-dashboard
sudo install -o root -g root -m 0755 scripts/production/vpn-firewall.sh /etc/life-dashboard/vpn-firewall
sudo /etc/life-dashboard/vpn-firewall apply
sudo /etc/life-dashboard/vpn-firewall check
```

Подставьте реально загруженную версию релиза. Узнайте числовой GID пользователя Nginx из этого образа. Создайте закрытый каталог для файла паролей. Следующая команда запросит пароль интерактивно и сохранит только его солёный хеш. Используйте длинный случайный пароль для отдельной учётной записи.

```bash
version='ЗАГРУЖЕННАЯ_ВЕРСИЯ'
frontend_image="life-dashboard-frontend:$version"
nginx_gid=$(sudo docker run --rm --network none --entrypoint id "$frontend_image" -g nginx)
sudo install -d -o root -g "$nginx_gid" -m 0750 /etc/life-dashboard/auth
sudo bash scripts/production/tls.sh password /etc/life-dashboard/auth owner "$nginx_gid"
sudo install -m 0600 .env.vpn.example .env.vpn
sudo bash scripts/production/production.sh vpn-check
sudo bash scripts/production/production.sh start "$version"
```

`vpn-check` должен пройти до запуска. В HTTPS-профиле Nginx публикуется только как `172.29.172.1:443/TCP`. Basic Auth применяется ко всем ресурсам этого сервера. Проверочный HTTP-адрес `/api/health` доступен только на loopback внутри контейнера. Nginx не передаёт заголовок `Authorization` в Spring Boot. В URL, JavaScript и манифесте учётных данных нет.

Затем установите только unit-файлы Life Dashboard и включите их таймеры.

```bash
sudo install -m 0644 docker/systemd/life-dashboard-vpn.{service,timer} /etc/systemd/system/
sudo install -m 0644 docker/systemd/life-dashboard-tls-expiry.{service,timer} /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now life-dashboard-vpn.timer life-dashboard-tls-expiry.timer
```

HTTPS-профиль задаёт `restart: "no"`. Сценарий создаёт контейнер без запуска, сверяет его фактическую публикацию порта и политику перезапуска, снова проверяет фильтр и выдаёт краткоживущий допуск через `/run`. Без допуска entrypoint завершится до старта Nginx. После загрузки VPS таймер ждёт `amn0` и AmneziaWG, восстанавливает правила, проверяет их и запускает HTTPS только при готовом backend. После сбоя проверки работающий HTTPS останавливается перед восстановлением правил. PostgreSQL и backend могут стартовать средствами Docker, их порты не публикуются. Правила восстанавливает таймер Life Dashboard, без загрузки общей копии firewall.

Для отката выполните `sudo bash scripts/production/production.sh vpn-disable`. При ошибке остановки правила останутся на месте. Чтобы снова разрешить HTTPS, примените `/etc/life-dashboard/vpn-firewall apply` через `sudo` и выполните `sudo bash scripts/production/production.sh vpn-enable`. Таймер возобновит работу активного релиза. После предрелизной копии таймер сохраняет паузу, пока backend остановлен.

## 5. Windows и Android

Перед импортом сверьте SHA-256 отпечаток публичного `ca.cer` с первоначальным. На Windows откройте `certmgr.msc` и импортируйте `ca.cer` в **Доверенные корневые центры сертификации → Сертификаты** текущего пользователя. Импорт должен сделать владелец устройства после отдельного согласия.

На Android откройте системные настройки безопасности и установите `ca.cer` как **сертификат CA**. На Pixel этот пункт обычно находится в разделе **Безопасность и конфиденциальность → Дополнительные настройки безопасности → Шифрование и учётные данные → Установить сертификат**. Откройте `https://172.29.172.1` в актуальном Chrome через AmneziaVPN и убедитесь, что сертификат принят. Введите логин и пароль через диалог браузера.

Basic Auth запоминается браузером. Установленная PWA может запросить пароль повторно или использовать уже сохранённые данные. После смены пароля новый сетевой запрос со старым паролем должен получать `401`. Очистка данных сайта и проверка в чистом профиле помогают отличить сетевой доступ от уже загруженного содержимого. При установке Chrome должен загрузить защищённый манифест со своими учётными данными. Если доступ к манифесту или установка не проходят на целевом Android, сначала проверьте доверие CA, `401` и меню установки. Защита манифеста остаётся включённой.

## 6. Приёмка на тестовых данных

1. С Windows без VPN удерживайте SSH доступным. С Android через VPN проверьте цепочку TLS и имя IP, затем проверьте доступ со свежим профилем. Без авторизации и с неверным паролем главная страница, `/manifest.webmanifest`, иконка, вложенный маршрут и `/api/health` должны отвечать `401`. С верным паролем проверьте эти же ресурсы, обложки и тестовую запись через интерфейс.
2. Установите PWA через меню Chrome, закройте и запустите её с иконки. Проверьте запуск без обычной панели браузера, запрос пароля или повторное использование сохранённых учётных данных и запросы API. Если Chrome создал только ярлык, который открывает обычную вкладку, проверка standalone-режима ещё не пройдена. После тестовой смены пароля проверьте отклонение старого пароля и повторный вход через браузер и PWA.
3. На Android выключите VPN и проверьте свежий запрос к приватному IP. Из отдельной сети без VPN проверьте TCP-порт 443 на публичных IPv4 и IPv6. Соединения к приложению устанавливать не должны. На хосте сверьте привязки через Docker и `ss`, а также отсутствие публикаций backend и PostgreSQL.
4. Перезапустите только Life Dashboard и повторите проверку HTTPS и фильтрации. При необходимости отдельно согласуйте тест перезагрузки VPS, чтобы подтвердить порядок автозапуска без незапланированного обрыва SSH и VPN. Реальные данные переносите после прохождения проверок.

Во время проверок смотрите счётчики и опубликованные порты. Для VPN-запросов должен расти счётчик разрешающего правила либо в `LDASH-VPN-FWD`, либо в `LDASH-VPN-IN`, в зависимости от пути. Тест прямых адресов контейнеров имеет смысл с клиента, у которого маршрут к ним действительно идёт через VPS. После отката проверьте доступность SSH и AmneziaWG и отсутствие трёх цепочек Life Dashboard. Тестовый перезапуск Docker затрагивает VPN, поэтому его проводят только при согласованном окне и доступе через консоль провайдера.

```bash
sudo /etc/life-dashboard/vpn-firewall check
sudo iptables -nvL LDASH-VPN-FWD
sudo iptables -nvL LDASH-VPN-IN
sudo ip6tables -nvL LDASH-VPN6-FWD
sudo docker port life-dashboard-prod-frontend-1
sudo ss -lntp '( sport = :443 )'
sudo journalctl -u life-dashboard-vpn.service -b
```

Для локальной проверки правил выполните в Linux `sudo bash scripts/production/vpn-firewall.test.sh`. Нужны iproute2, iptables с IPv6 и Python 3. Сценарий запускает тестовые соединения в отдельных сетевых пространствах и использует имитацию Docker для проверки владельцев мостов и остановки. Работающий Docker и настройки сети хоста для этого теста не используются.

Доступ снаружи проверяется отдельно на VPS. Если сторонняя служба очистит или переставит правила при уже работающем Nginx, таймер обнаружит это при очередной проверке. Для плановых изменений firewall сначала выполните `vpn-disable`, чтобы исключить промежуток без фильтра.

## 7. Продление и смена пароля

`life-dashboard-tls-expiry.timer` ежедневно проверяет текущий сертификат в 09:00 UTC. Если до конца срока не более 30 дней, unit завершается с ошибкой и пишет предупреждение в журнал. Проверить можно командой `sudo journalctl -u life-dashboard-tls-expiry.service`. Таймер предупреждает о сроке, а подпись выполняется локальным CA.

Для продления повторите `server-request` с новым именем комплекта, подпишите CSR тем же CA и разместите сертификат в новом каталоге. У файлов нового комплекта проверьте права. Выполните `tls.sh activate` с новым именем, затем `production.sh vpn-reload`. Команда проверяет действующий VPN-фильтр, выполняет `nginx -t` и плавно загружает конфигурацию. При ошибке снова выберите предыдущий действующий комплект и повторите `vpn-reload`. Устройства продолжают доверять тому же CA, а адрес PWA сохраняется.

Для смены пароля снова выполните `tls.sh password` с тем же каталогом и пользователем. Файл заменяется атомарно внутри смонтированного каталога. Проверьте отказ для старого пароля и вход с новым. Пароли, их хеши и ключи TLS не переносятся в обычной копии базы и обложек.
