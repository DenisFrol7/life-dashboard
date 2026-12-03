import { useEffect, useRef, useState, type ChangeEvent } from 'react'
import { exportData, importData, type DataTransferResult } from '../api/dataTransfer'
import { getApiErrorMessage } from '../api/client'
import { useToast } from '../components/ToastContext'
import { useTheme, type ThemeMode } from '../components/ThemeContext'
import { Download, Laptop, Moon, Sun, Upload } from 'lucide-react'
import { SettingsImportDialog } from '../components/SettingsImportDialog'
import { useFormMutation } from '../hooks/useFormMutation'
import './SettingsPage.css'

const themeOptions = [
  { value: 'light' as ThemeMode, icon: Sun, label: 'Светлая' },
  { value: 'dark' as ThemeMode, icon: Moon, label: 'Тёмная' },
  { value: 'system' as ThemeMode, icon: Laptop, label: 'Системная' },
]

export function SettingsPage() {
  const { showToast } = useToast()
  const { mode, setMode } = useTheme()
  const inputRef = useRef<HTMLInputElement>(null)
  const importButtonRef = useRef<HTMLButtonElement>(null)
  const errorRef = useRef<HTMLDivElement>(null)
  const resultRef = useRef<HTMLDivElement>(null)
  const [operation, setOperation] = useState<'export' | 'import'>('export')
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [importError, setImportError] = useState<string | null>(null)
  const [result, setResult] = useState<DataTransferResult | null>(null)
  const mutations = useFormMutation()
  const { pending } = mutations
  useEffect(() => { if (error) { errorRef.current?.scrollIntoView({ block: 'nearest' }); errorRef.current?.focus({ preventScroll: true }) } }, [error])
  useEffect(() => { if (result) { resultRef.current?.scrollIntoView({ block: 'nearest' }); resultRef.current?.focus({ preventScroll: true }) } }, [result])

  const download = async () => {
    if (pending || file) return
    await mutations.run('save', async () => { setOperation('export'); setError(null); await exportData() }, {
      onSuccess: () => showToast('Экспорт данных создан'),
      onError: reason => setError(getApiErrorMessage(reason, 'Не удалось экспортировать данные')),
    })
  }

  const chooseFile = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = event.target.files?.[0]
    event.target.value = ''
    if (!selected || pending || file) return
    setError(null); setImportError(null)
    if (!selected.name.toLocaleLowerCase().endsWith('.json')) { setError('Выберите JSON-файл экспорта Life Dashboard.'); return }
    if (selected.size === 0) { setError('Архив пуст. Выберите другой JSON-файл.'); return }
    if (selected.size > 50 * 1024 * 1024) { setError('Размер архива не должен превышать 50 МБ.'); return }
    setFile(selected)
  }
  const closeImport = () => { if (!pending) { setFile(null); setImportError(null) } }
  const upload = async () => {
    if (!file || pending) return
    await mutations.run('save', async () => { setOperation('import'); setImportError(null); setResult(null); return importData(file) }, {
      onSuccess: imported => { setFile(null); setResult(imported); showToast('Импорт данных завершён') },
      onError: reason => setImportError(getApiErrorMessage(reason, 'Не удалось импортировать данные')),
    })
  }

  return <div className="settings-page">
    <section className="settings-intro"><p className="eyebrow">Внешний вид</p><h2>Тема оформления</h2><p>Выберите комфортное оформление. Системный режим следует настройкам вашего устройства.</p></section>
    <section className="theme-selector" aria-label="Тема оформления">
      {themeOptions.map(({ value, icon: Icon, label }) => <button aria-pressed={mode === value} type="button" onClick={() => setMode(value)} key={value}><span><Icon aria-hidden="true" /></span><strong>{label}</strong></button>)}
    </section>
    <section className="settings-intro"><p className="eyebrow">Данные</p><h2>Экспорт и импорт</h2><p>Сохраните все записи Life Dashboard в переносимый JSON-архив или восстановите ранее экспортированные данные.</p></section>
    {error && <div ref={errorRef} tabIndex={-1} className="settings-error" role="alert"><strong>Не удалось выполнить действие</strong><p>{error}</p></div>}
    {result && <div ref={resultRef} tabIndex={-1} className="settings-success" role="status"><strong>Импорт завершён</strong><dl><div><dt>Восстановлено строк</dt><dd>{result.rowCount.toLocaleString('ru-RU')}</dd></div><div><dt>Автоматическая копия прежних данных</dt><dd>{result.backupFile}</dd></div></dl></div>}
    <section className="settings-transfer-grid">
      <article className="settings-card"><div className="settings-card-heading"><span className="settings-card-icon" aria-hidden="true"><Download /></span><h3>Экспорт данных</h3></div><p>Скачивает записи всех разделов, справочники и историю. Изображения обложек в JSON не входят — их нужно сохранять отдельно.</p><button type="button" className="primary-button icon-button settings-export" disabled={pending || Boolean(file)} onClick={() => void download()}><Download aria-hidden="true" />{pending && operation === 'export' ? 'Создаём файл…' : 'Скачать JSON'}</button></article>
      <article className="settings-card danger"><div className="settings-card-heading"><span className="settings-card-icon" aria-hidden="true"><Upload /></span><h3>Импорт данных</h3></div><p>Полностью заменяет текущие записи данными из JSON-архива Life Dashboard. Совместимость архива проверяется перед заменой.</p><input ref={inputRef} type="file" accept="application/json,.json" aria-label="JSON-архив Life Dashboard" onChange={chooseFile} /><button ref={importButtonRef} type="button" className="danger-button icon-button settings-import" disabled={pending || Boolean(file)} onClick={() => inputRef.current?.click()}><Upload aria-hidden="true" />{pending && operation === 'import' ? 'Импортируем…' : 'Выбрать архив'}</button></article>
    </section>
    <section className="settings-safety"><h3>Как защищены данные</h3><ul><li>Архив и совместимость схемы данных проверяются до начала замены записей.</li><li>Перед импортом в папке <code>backups</code> автоматически создаётся JSON-копия прежних данных.</li><li>При ошибке импорта прежние данные сохраняются.</li></ul></section>
    {file && <SettingsImportDialog file={file} pending={pending} error={importError} returnFocusTo={importButtonRef.current} onClose={closeImport} onConfirm={() => void upload()} />}
  </div>
}
