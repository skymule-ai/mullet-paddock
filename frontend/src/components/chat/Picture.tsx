import { X } from "lucide-react";
import { useRef } from "react";

import { IconButton } from "../ui/IconButton";

/** A picture as a small thumbnail that opens at full size. */
export function Picture({ src, alt }: { src: string; alt: string }) {
  const viewer = useRef<HTMLDialogElement>(null);
  const close = () => viewer.current?.close();
  return (
    <>
      <button type="button" className="chat-thumbnail" aria-haspopup="dialog" title="Open at full size" onClick={() => viewer.current?.showModal()}>
        <img src={src} alt={alt} />
      </button>
      {/* The picture covers the whole dialog, so a click on the dialog itself is one on the backdrop. */}
      <dialog ref={viewer} className="chat-viewer" aria-label={alt} onClick={(event) => event.target === event.currentTarget && close()}>
        <img src={src} alt={alt} />
        <IconButton label="Close picture" onClick={close}>
          <X size={16} />
        </IconButton>
      </dialog>
    </>
  );
}
