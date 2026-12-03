import { GameImportDialog, type GameImportDialogProps } from './GameImportDialog'

export function SteamImportDialog(props: GameImportDialogProps) {
  return <GameImportDialog provider="STEAM" {...props} />
}
