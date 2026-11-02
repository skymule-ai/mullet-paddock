import { Box, CloudDownload, Download, FolderOpen, Map as MapIcon, Redo2, Trash2, Undo2 } from "lucide-react";
import type { ChangeEvent } from "react";

import { useErgodicDraft } from "../../../features/missions/ergodic/draftStore";
import { IconButton } from "../../ui/IconButton";

interface BuilderToolbarProps {
  onOpen: (event: ChangeEvent<HTMLInputElement>) => void;
  onDownload: () => void;
  onDownloadOffline: () => void;
  busy: boolean;
}

/**
 * The builder's history, view and file actions.
 *
 * @param props.busy - A file or tile operation is running.
 */
export function BuilderToolbar({ onOpen, onDownload, onDownloadOffline, busy }: BuilderToolbarProps) {
  const { draft, view, readOnly, past, future, undo, redo, clear, setView } = useErgodicDraft();

  return (
    <div className="mission-toolbar" role="toolbar" aria-label="Mission tools">
      <IconButton label="Undo" onClick={undo} disabled={readOnly || past.length === 0}>
        <Undo2 size={15} />
      </IconButton>
      <IconButton label="Redo" onClick={redo} disabled={readOnly || future.length === 0}>
        <Redo2 size={15} />
      </IconButton>
      <IconButton label="Erase all" onClick={clear} disabled={readOnly || (!draft.area && draft.blobs.length === 0)}>
        <Trash2 size={15} />
      </IconButton>
      <IconButton label={view === "3d" ? "2D view" : "3D view"} onClick={() => setView(view === "3d" ? "2d" : "3d")} pressed={view === "3d"}>
        {view === "3d" ? <MapIcon size={15} /> : <Box size={15} />}
      </IconButton>
      <label className="icon-button" title="Open a mission file" aria-label="Open a mission file">
        <FolderOpen size={15} />
        <input type="file" accept="application/json,.json" hidden onChange={onOpen} />
      </label>
      <IconButton label="Download mission file" onClick={onDownload} disabled={!draft.area || draft.blobs.length === 0}>
        <Download size={15} />
      </IconButton>
      <IconButton label="Download this area for offline use" onClick={onDownloadOffline} disabled={busy}>
        <CloudDownload size={15} />
      </IconButton>
    </div>
  );
}
