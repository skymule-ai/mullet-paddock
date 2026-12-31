import { Check, ChevronDown } from "lucide-react";
import { useId, useRef, type MouseEvent } from "react";

import type { ChatModel } from "../../api/duetto";
import { ProviderIcon } from "./ProviderIcon";

interface ModelPickerProps {
  models: ChatModel[];
  /** The name of the one in use. */
  model: string;
  disabled: boolean;
  /** One that is ready, or that can be loaded. */
  onChoose: (model: ChatModel) => void;
}

/**
 * The model in use, and a menu of all of them. The menu is a native popover, which closes on Escape
 * and on a click outside by itself; React 18's types do not know its attributes, hence the spreads. Its
 * entries are plain buttons, so Tab is all the keyboard needs.
 */
export function ModelPicker({ models, model, disabled, onChoose }: ModelPickerProps) {
  const id = useId();
  const menu = useRef<HTMLDivElement>(null);
  const current = models.find(({ name }) => name === model);

  // The popover lives in the top layer, so it is placed in the window's coordinates, under the button.
  function place(event: MouseEvent<HTMLButtonElement>) {
    const { left, bottom, width } = event.currentTarget.getBoundingClientRect();
    Object.assign(menu.current!.style, { left: `${left}px`, top: `${bottom + 4}px`, width: `${width}px` });
  }

  return (
    <div className="chat-picker">
      <button type="button" className="chat-picker-button" disabled={disabled || models.length === 0} onClick={place} {...{ popovertarget: id }}>
        {current ? (
          <>
            <ProviderIcon provider={current.provider} />
            <span className="chat-picker-text">
              {current.label}
              <span>{current.detail}</span>
            </span>
          </>
        ) : (
          <span className="chat-picker-text">No model</span>
        )}
        <ChevronDown size={14} />
      </button>
      <div ref={menu} id={id} className="chat-menu" role="group" aria-label="Models" {...{ popover: "auto" }}>
        {models.map((each) => {
          const { name, label, detail, provider, ready, loadable, outside } = each;
          return (
            <button
              key={name}
              type="button"
              aria-pressed={name === model}
              disabled={disabled || !(ready || loadable)}
              onClick={() => !(ready && name === model) && onChoose(each)}
              {...{ popovertarget: id, popovertargetaction: "hide" }}
            >
              <ProviderIcon provider={provider} />
              <span className="chat-menu-text">
                {label}
                <span>{detail}</span>
                {outside && <span>Outside our network</span>}
                {!ready && <span>{outside ? "Needs a key that works" : loadable ? "Not loaded: choose it to load it" : "Not available now"}</span>}
              </span>
              {name === model && <Check size={16} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}
