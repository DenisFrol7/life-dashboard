# Перенос данных в действующий production Life Dashboard

Процедура сохраняет имя проекта `life-dashboard-prod`, версию `1.9.0-prod.1`, HTTPS и настройки резервного копирования. PostgreSQL и обложки сначала восстанавливаются в отдельную пару томов. Сценарий сверяет историю миграций Flyway, структуру PostgreSQL и ссылки на обложки. Перед переключением он останавливает frontend и backend, создаёт и проверяет отдельный полный ZIP прежнего состояния. Исходная пара томов сохраняется до подтверждения результата.

## 1. Создать полный ZIP на Windows

Остановите локальный backend, оставив PostgreSQL доступным. Сохраните локальную БД и каталог обложек до приёмки. В PowerShell из корня проекта:

```powershell
.\scripts\backup.ps1
$zip = (Get-ChildItem .\backups -Filter 'life-dashboard_*.zip' -File |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1).FullName
(Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash
```

Сверьте, что выбран именно только что созданный полный ZIP. Запишите SHA-256 и несколько контрольных значений для приёмки, например даты и шаги, названия книг с обложками и последнюю запись журнала. Архив содержит данные, дамп и обложки. Ключи API задаются отдельно.

## 2. Доставить архив и обновить сценарии

Используйте доверенный административный SSH-доступ через уже настроенное подключение. На VPS создайте закрытый каталог командой `install -d -m 0700 "$HOME/life-dashboard-incoming"`. В примере `vps-admin` означает ваш SSH-псевдоним или логин и адрес.

```powershell
$vps = 'vps-admin'
scp.exe -o StrictHostKeyChecking=yes $zip "${vps}:life-dashboard-incoming/source.zip"
```

На VPS перенесите ZIP в защищённый каталог, сравните SHA-256 с вычисленным на Windows и проверьте свободное место. Пример для стандартного пути установки:

```bash
sudo install -d -o root -g root -m 0700 /opt/life-dashboard/.production/import
sudo chmod 0600 "$HOME/life-dashboard-incoming/source.zip"
sudo mv -nT "$HOME/life-dashboard-incoming/source.zip" /opt/life-dashboard/.production/import/source.zip
sudo chown root:root /opt/life-dashboard/.production/import/source.zip
cd /opt/life-dashboard
sudo sha256sum .production/import/source.zip
df -h /opt/life-dashboard
sudo docker info --format '{{.DockerRootDir}}'
```

Если защищённый каталог уже содержит `source.zip`, команда сохраняет имеющийся файл. Сверьте его SHA-256 перед использованием или выберите другое имя для нового ZIP.

Передайте в отдельный временный каталог, например `$HOME/life-dashboard-data-update`, файлы `compose.data.yaml`, `scripts/production/production.sh`, `scripts/production/data_migration.sh` и `scripts/production/backup_archive.py`. Сохраните структуру путей. Установите вспомогательные файлы, затем атомарно замените запускаемый VPN-таймером сценарий:

```bash
stage="$HOME/life-dashboard-data-update"
for file in compose.data.yaml scripts/production/data_migration.sh scripts/production/backup_archive.py; do
  sudo install -m 0644 "$stage/$file" "/opt/life-dashboard/$file"
done
sudo install -m 0644 "$stage/scripts/production/production.sh" \
  /opt/life-dashboard/scripts/production/.production.sh.new
sudo mv -Tf /opt/life-dashboard/scripts/production/.production.sh.new \
  /opt/life-dashboard/scripts/production/production.sh
```

Образы, unit-файлы systemd, правила VPN, firewall, SSH, сертификаты и Basic Auth используются уже установленные. Проводите миграцию вне обычного времени ночного бэкапа. Сценарий держит блокировку проекта на весь цикл. После прерывания сохранённая фаза блокирует обычный запуск и бэкапы, пока оператор не выполнит откат или приёмку.

## 3. Проверить и заменить данные

Из `/opt/life-dashboard`:

```bash
sudo python3 scripts/production/backup_archive.py verify .production/import/source.zip
sudo bash scripts/production/production.sh status 1.9.0-prod.1
sudo bash scripts/production/production.sh replace-data .production/import/source.zip \
  --confirm life-dashboard-prod
```

Подтверждение именем проекта разрешает заменить активную пару томов. Сценарий проверяет запас на импорт, развёрнутый дамп, индексы, WAL, обложки и предмиграционный ZIP. Для планирования он умножает развёрнутый поток SQL на шесть и учитывает исходное состояние отдельно. Проверки требуют **минимум 2 ГиБ плюс расчётный рабочий объём** на файловых системах состояния и томов. Во время загрузки временной PostgreSQL дополнительно проверяется запас с буфером. На VPS с 3,4 ГиБ свободного места решение зависит от фактического размера архива. При отказе по месту освободите место штатными средствами или увеличьте диск. Расчёт с запасом и периодическая проверка не заменяют квоту файловой системы и не ограничивают расход места посторонними процессами.

Если схема отличается, обновите локальный источник до совместимой схемы и создайте новый ZIP. Не корректируйте историю Flyway вручную. При ошибке запуска сценарий пытается вернуть исходную пару и проверить готовность приложения. При завершении процесса без обработки сигнала или незавершённом автоматическом откате выполните:

```bash
sudo bash scripts/production/production.sh data-rollback --confirm life-dashboard-prod
```

Устраните причину, если при возвращении старых томов сервис не проходит проверку, и повторите ту же команду. Если изменение уже принято и старые тома удалены, восстановите `.production/life-dashboard-prod/backups/pre-data-restore.zip` в отдельный пустой проект по [инструкции внешних бэкапов](external-backups.md#4-диагностика-смена-ключа-и-восстановление). Этот ZIP формируется перед переключением и не попадает в ротацию ежедневных копий.

## 4. Проверить и принять миграцию

До приёмки воздержитесь от новых записей. Откройте приложение через VPN с Basic Auth и проверьте, что совпали контрольные значения, открываются обложки, а прежние тестовые записи отсутствуют. Проверьте запуск установленной PWA после обновления экрана. На VPS выполните:

```bash
sudo bash scripts/production/production.sh status 1.9.0-prod.1
sudo bash scripts/production/production.sh vpn-check
```

Если данные не совпадают, выполните `data-rollback`, пока сохраняется исходная пара. Записи, внесённые в восстановленную базу во время приёмки, при откате будут потеряны. После успешной проверки подтвердите удаление исходной пары:

```bash
sudo bash scripts/production/production.sh data-accept --confirm life-dashboard-prod
```

`data-accept` проверяет готовность приложения и предмиграционный ZIP перед удалением прежней пары томов. При прерывании этой команды повторите её после проверки состояния. Текущие имена томов определяет файл `.production/life-dashboard-prod/data-slot`. Сохраните его вместе с конфигурацией развёртывания. Штатные команды после приёмки используют выбранные тома автоматически. При дальнейших обновлениях оставляйте в production сценарий и Compose-профиль с поддержкой этого файла.

## 5. Добавить API-ключи

На VPS отредактируйте существующий `.env.prod` через редактор. Сохраните действующие PostgreSQL-настройки. Добавьте только нужные значения из `.env.prod.example`, например `KINOPOISK_API_KEY` или `GOOGLE_BOOKS_API_KEY`. Для буквальных значений с `$` используйте одинарные кавычки в env-файле. Храните реальные значения только в production-файле с правами `0600`. Не выводите итоговую Compose-конфигурацию или переменные контейнера в журнал.

```bash
sudo chmod 0600 /opt/life-dashboard/.env.prod
sudoedit /opt/life-dashboard/.env.prod
cd /opt/life-dashboard
sudo bash scripts/production/production.sh start 1.9.0-prod.1
sudo bash scripts/production/production.sh status 1.9.0-prod.1
```

Проверьте нужные интеграции через интерфейс. Повторный запуск применяет env к backend и использует действующую VPN-проверку для frontend.

## 6. Создать первую копию после миграции

Дневной архив по умолчанию имеет одно имя на дату UTC. Чтобы сохранить прежний архив текущей даты перед внеплановым запуском, скопируйте его в защищённый каталог администратора или скачайте существующую копию на Windows. Затем запустите штатную службу:

```bash
sudo systemctl start life-dashboard-backup.service
sudo journalctl -u life-dashboard-backup.service -n 40 --no-pager
sudo python3 /opt/life-dashboard/scripts/production/backup_archive.py verify \
  "/opt/life-dashboard/.production/life-dashboard-prod/backups/daily-$(date -u +%F).zip"
```

Проверьте публикацию SHA-256 и скачивание на Windows. Исходный локальный ZIP и предмиграционную копию храните до подтверждения первого внешнего бэкапа. После приёмки копии ZIP, доставленные только для импорта, можно убрать с VPS, чтобы вернуть место.

## Локальная репетиция

На Linux или в WSL с доступом к Docker запустите `bash scripts/production/data-migration.test.sh /путь/к/release.env`. Тест использует загруженные образы, отдельный Compose-проект, случайный loopback-порт и синтетические записи. Он проверяет архив и обложки, ограничение места, отказ при различии схем, откат при сбое запуска и восстановление после прерывания.
