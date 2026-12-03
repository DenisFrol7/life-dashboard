import { GameImportDialog, type GameImportDialogProps } from './GameImportDialog'

export function XboxImportDialog(props: GameImportDialogProps) {
  return <GameImportDialog provider="XBOX" {...props} />
}
