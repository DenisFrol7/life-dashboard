# Внешние резервные копии Life Dashboard

Таймер VPS создаёт дневной ZIP в 04:00 UTC. Включаемая отдельно публикация обновляет до семи ZIP и `SHA256SUMS` в chroot пользователя `ld-backup`. Планировщик Windows забирает те же архивы через существующий SSH-порт. Проверенные локальные файлы остаются на диске Windows после ротации на VPS. Формат полного архива и Docker-образы совместимы с `1.9.0-prod.1`.

## 1. Подготовка VPS

Оставьте открытой текущую административную SSH-сессию. Перенесите файлы во временный каталог, например `$HOME/life-dashboard-backup-update`, сохраняя пути:

- `scripts/production/production.sh`, `backup_archive.py`, `publish_backups.py`, `setup-backup-sftp.sh`
- `docker/ssh/life-dashboard-backup.conf`
- `docker/systemd/life-dashboard-backup.service.d/90-external-backup.conf`

Для новой установки нужны OpenSSH Server, Bash, Python 3.11 или новее и штатный таймер из [production-инструкции](production.md). Если пользователь и ключ уже настроены вручную, запустите сценарий без аргументов. Он проверит действующие ограничения и сохранит ручной SSH drop-in, если параметры совпадают. Новый drop-in в этом случае не создаётся.

```bash
cd "$HOME/life-dashboard-backup-update"
sudo bash scripts/production/setup-backup-sftp.sh
```

При новой установке сначала создайте на Windows отдельный Ed25519-ключ. Выберите имя, которого ещё нет, и оставьте парольную фразу пустой для запуска задания без ввода. Храните приватный файл в личном `.ssh` с доступом только к вашей учётной записи.

```powershell
$key = Join-Path $env:USERPROFILE '.ssh\life-dashboard-backup'
ssh-keygen.exe -t ed25519 -f $key
```

Передайте на VPS только файл `.pub` через административный SSH-доступ. На VPS выполните:

```bash
sudo bash scripts/production/setup-backup-sftp.sh --key "$HOME/life-dashboard-backup.pub"
```

Сценарий создаёт системного пользователя при необходимости. Проверяет shell `nologin`, группы и действующие настройки `ld-backup` и `root`. Он сохраняет публичный ключ с `restrict` и перезагружает только конфигурацию SSH при установке нового drop-in. Ошибка проверки или reload возвращает прежний drop-in и ключ. Уже созданный системный пользователь и выделенные каталоги остаются для повторной настройки. Если текущие ограничения отличаются, сценарий завершится с ошибкой. Сравните их через `sshd -T -C user=ld-backup,host=localhost,addr=127.0.0.1` и скорректируйте только выделенную конфигурацию `ld-backup`.

Откройте вторую административную SSH-сессию и проверьте, что доступ сохранился. Для `ld-backup` используйте SFTP с доверенным host key и убедитесь, что чтение работает, а `mkdir`, `put` и терминал недоступны.

## 2. Переход с ручного systemd override

1. Остановите только `life-dashboard-backup.timer`. Если `life-dashboard-backup.service` ещё выполняется, дождитесь завершения, чтобы штатное восстановление приложения успело отработать.

   ```bash
   sudo systemctl stop life-dashboard-backup.timer
   sudo systemctl show -p ActiveState -p SubState life-dashboard-backup.service
   sudo systemctl cat life-dashboard-backup.service
   ```

2. Установите новые сценарии. Замените `production.sh` атомарно, чтобы VPN reconcile мог продолжать работу во время обновления.

   ```bash
   stage="$HOME/life-dashboard-backup-update"
   for file in scripts/production/backup_archive.py scripts/production/publish_backups.py \
     scripts/production/setup-backup-sftp.sh docker/ssh/life-dashboard-backup.conf; do
     sudo install -D -m 0644 "$stage/$file" "/opt/life-dashboard/$file"
   done
   sudo install -m 0644 "$stage/scripts/production/production.sh" \
     /opt/life-dashboard/scripts/production/.production.sh.new
   sudo mv -Tf /opt/life-dashboard/scripts/production/.production.sh.new \
     /opt/life-dashboard/scripts/production/production.sh
   ```

3. Если в `/etc/systemd/system/life-dashboard-backup.service.d/override.conf` есть только две прежние команды `ExecStartPost` для `rsync` и `backup-checksums.sh`, сохраните его вне каталога drop-in. Если в нём есть другие настройки, сохраните копию и удалите вручную только эти две команды. Проверьте остальные drop-in по выводу `systemctl cat`.

   ```bash
   sudo install -d -m 0700 /root/life-dashboard-backup-migration
   sudo mv -n /etc/systemd/system/life-dashboard-backup.service.d/override.conf \
     /root/life-dashboard-backup-migration/override.conf
   ```

4. Установите новый drop-in, перечитайте unit и проверьте, что у службы только одна команда публикации. Архивы, тома и расписание остаются прежними.

   ```bash
   cd /opt/life-dashboard
   sudo install -d -m 0755 /etc/systemd/system/life-dashboard-backup.service.d
   sudo install -m 0644 "$stage/docker/systemd/life-dashboard-backup.service.d/90-external-backup.conf" \
     /etc/systemd/system/life-dashboard-backup.service.d/90-external-backup.conf
   sudo systemctl daemon-reload
   sudo systemctl cat life-dashboard-backup.service
   sudo systemctl show -p ExecStartPost life-dashboard-backup.service
   ```

5. Опубликуйте уже существующие дневные архивы или запустите полный цикл с тестовыми данными. Полный цикл кратко останавливает приложение. После проверки включите таймер.

   ```bash
   sudo bash scripts/production/production.sh publish-backups
   sudo bash -c 'cd /var/lib/life-dashboard-backup/backups && sha256sum -c SHA256SUMS'
   sudo systemctl start life-dashboard-backup.service
   sudo journalctl -u life-dashboard-backup.service -n 50 --no-pager
   sudo systemctl enable --now life-dashboard-backup.timer
   ```

Публикация через `ExecStartPost` идёт после успешного бэкапа и восстановления приложения. Публикуются только дневные ZIP с допустимыми календарными датами. Новый или изменившийся ZIP проверяется по внутреннему манифесту и устанавливается атомарно. `SHA256SUMS` заменяется после ZIP, затем удаляются выбывшие дневные архивы. Во время перехода между файлами клиент может увидеть разные версии. В этом случае Windows не заменяет проверенные локальные копии и перечитывает публикацию в новой попытке.

В штатном режиме учитывайте обе копии семи дневных ZIP на VPS и место на один временный ZIP. Проверяйте `df -h` и сохраняйте запас диска не менее 2 ГиБ. Предрелизный архив остаётся только в основном каталоге. При необходимости вернуть ручную публикацию остановите таймер, дождитесь завершения службы, уберите только новый drop-in, восстановите сохранённые две команды, затем выполните `daemon-reload` и включите таймер. Старый `/etc/life-dashboard/backup-checksums.sh` можно оставить до успешной приёмки.

## 3. Windows и Планировщик

Используйте встроенный OpenSSH с поддержкой SFTP в `scp`. Перед автоматизацией подтвердите отпечаток ключа хоста по уже доверенной административной SSH-сессии. Например, для Ed25519 можно получить отпечаток на VPS командой `sudo ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`. Сверьте его при первом интерактивном подключении и только после совпадения сохраните хост в `%USERPROFILE%\.ssh\known_hosts`. Сценарий использует этот набор доверия, проверяет ключ хоста строго и не запрашивает пароль. Для нестандартного порта задайте `-Port` и проверьте запись `[хост]:порт`.

Скопируйте новый загрузчик на место прежнего, сохранив копию ручного сценария вне папки архивов. Перед обновлением убедитесь, что старая задача не запущена. Пример с диском `E:` и фиктивным DNS-именем:

```powershell
$destination = 'E:\LifeDashboardBackups'
$server = 'backup.example'
$key = Join-Path $env:USERPROFILE '.ssh\life-dashboard-backup'
New-Item -ItemType Directory -Force -Path $destination | Out-Null
Copy-Item .\scripts\production\download-backups.ps1 -Destination $destination -Force

& "$destination\download-backups.ps1" -Server $server -BackupRoot $destination -PrivateKeyPath $key
.\scripts\production\register-backup-task.ps1 -Server $server -BackupRoot $destination `
  -PrivateKeyPath $key -At '08:00:00'
```

Регистрация обновляет задачу `Life Dashboard Backup` с этим именем. Она выполняется только для вошедшего пользователя, с обычными правами и временем Windows. Пропущенный запуск запускается при первой возможности. При ошибке предусмотрено до трёх повторов через 15 минут, лимит выполнения один час и игнорирование параллельного запуска. Задача не будит компьютер. Для ручной настройки используйте те же параметры и действие `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "E:\LifeDashboardBackups\download-backups.ps1" -Server backup.example -BackupRoot "E:\LifeDashboardBackups" -PrivateKeyPath "ПУТЬ_К_КЛЮЧУ"` с рабочим каталогом `E:\LifeDashboardBackups`.

Для одного запуска сценарий делает до трёх попыток получить согласованный набор. Архивы, уже совпадающие по SHA-256, остаются на месте. Ротация удаляет только дневные ZIP старше 30 календарных дат UTC, включая текущую. Удаление выполняется только при наличии проверенного архива за **сегодня по UTC в публикации**. Если свежей копии нет, сценарий сохраняет скачанные проверенные архивы, пропускает ротацию и завершает задачу с ошибкой для повтора. Отсутствие файла на VPS само по себе к удалению на Windows не приводит. Журнал `logs\backup.log` ротируется примерно по 1 МиБ с четырьмя предыдущими файлами.

## 4. Диагностика, смена ключа и восстановление

- **Служба бэкапа.** Проверьте `journalctl -u life-dashboard-backup.service` и `systemctl list-timers life-dashboard-backup.timer`. При занятой блокировке бэкап и публикация ждут до 120 секунд. Если реальное обслуживание заняло дольше, дождитесь его завершения и запустите службу вручную. При необходимости лимит ожидания можно задать переменной `LD_BACKUP_LOCK_TIMEOUT` от 1 до 900 секунд.
- **Публикация.** Сравните список дневных архивов в обоих каталогах, запустите `sha256sum -c SHA256SUMS` из SFTP-каталога. Если базовый бэкап успешен и упала только доставка, повторите `production.sh publish-backups`. На Windows проверьте `logs\backup.log`, результат последнего запуска в Планировщике, доступность диска, ключ и стандартный `known_hosts`. При несовпадении ключа хоста сверьте серверный отпечаток через доверенный административный доступ.
- **Смена и отзыв ключа.** Сгенерируйте новую пару вне репозитория и передайте только `.pub`. На VPS запустите `setup-backup-sftp.sh --key /путь/к/новому.pub`, затем укажите новый приватный ключ при регистрации задачи. Проверьте, что старый ключ больше не открывает SFTP. Для отзыва без замены выполните `setup-backup-sftp.sh --revoke`. Отзыв блокирует новые подключения. Чтобы прервать уже открытый сеанс при компрометации, завершите процессы пользователя `ld-backup` отдельно.
- **Проверка локального ZIP.** Для свежей копии сравните `Get-FileHash -Algorithm SHA256` с соответствующей строкой VPS `SHA256SUMS`. Для архива, уже удалённого ротацией на VPS, проверьте его внутренний манифест командой `python3 scripts/production/backup_archive.py verify /путь/к/копии.zip` в Linux/WSL с Python 3.11+.
- **Репетиция восстановления.** Перенесите проверенный ZIP по административному SSH. Подготовьте пустой проект `life-dashboard-prod-recovery` с отдельным env-файлом и свободным loopback-портом, например `8089`. Задайте `LD_VPN_ENV` на отсутствующий файл, чтобы использовать локальный HTTP-профиль репетиции. Укажите эти же переменные при запуске и проверке. Исходный production-проект и его тома остаются доступны. См. [production-инструкцию](production.md).

  ```bash
  cd /opt/life-dashboard
  sudo env LD_PROJECT_NAME=life-dashboard-prod-recovery LD_RUNTIME_ENV=/opt/life-dashboard/.env.recovery \
    LD_VPN_ENV=/opt/life-dashboard/.vpn-recovery-disabled \
    bash scripts/production/production.sh restore 1.9.0-prod.1 /path/to/verified-backup.zip
  ```

После восстановления запустите тот же отдельный проект, проверьте записи и обложки. На первом прогоне используйте только тестовые данные.

## 5. Локальные регрессионные проверки

В Linux/WSL из корня репозитория запустите:

```bash
bash scripts/production/backup-lock.test.sh
python3 -B scripts/production/publish-backups.test.py
sudo bash scripts/production/setup-backup-sftp.test.sh
```

Для SFTP-теста нужен локальный OpenSSH Server. Тест использует изолированные пространства имён, временные ключи и тестовый ZIP. На Windows запустите `powershell.exe -NoProfile -File scripts/production/download-backups.test.ps1`. Этот тест подменяет транспорт, проверяя безопасную замену ZIP и ротацию. Фактический запуск Планировщиком с вашим ключом проверьте после установки.
