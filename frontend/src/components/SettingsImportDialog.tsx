import { SeriesFormDialog } from './SeriesFormDialog'
import './SettingsImportDialog.css'

const fileSize = (bytes: number) => {
  const format = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })
  return bytes >= 1024 * 1024 ? `${format.format(bytes / (1024 * 1024))} МБ` : bytes >= 1024 ? `${format.format(bytes / 1024)} КБ` : `${bytes} Б`
}

export function SettingsImportDialog({ file, pending, error, returnFocusTo, onClose, onConfirm }: {
  file: File; pending: boolean; error: string | null; returnFocusTo: HTMLElement | null; onClose: () => void; onConfirm: () => void
}) {
  return <SeriesFormDialog title="Импорт данных" eyebrow="Настройки" error={error} pending={pending} closeDisabled={pending} returnFocusTo={returnFocusTo} onClose={onClose} onSubmit={event => { event.preventDefault(); onConfirm() }} actions={<>
    <button type="button" className="secondary-button" disabled={pending} onClick={onClose}>Отмена</button>
    <button type="submit" className="danger-button settings-import-confirm" disabled={pending}>{pending ? 'Импортируем…' : 'Заменить данные'}</button>
  </>}>
    <div className="settings-import-file"><span>Выбранный архив</span><strong>{file.name}</strong><span>{fileSize(file.size)}</span></div>
    <p className="settings-import-warning">Текущие записи всех разделов будут заменены данными из этого архива.</p>
    <p className="series-editor-hint">Перед заменой создаётся резервная копия прежних данных. Архив проверяется до начала импорта; несовместимый файл не изменит записи.</p>
    {pending && <p className="series-editor-hint" role="status">Проверяем архив и восстанавливаем данные…</p>}
  </SeriesFormDialog>
}
