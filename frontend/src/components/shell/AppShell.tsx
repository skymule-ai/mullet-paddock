import type { Map as MapLibreMap } from "maplibre-gl";
import { useState, useSyncExternalStore, type CSSProperties } from "react";

import { pageFromHash } from "../../app/routes";
import { useChatStore } from "../../features/chat/chatStore";
import { useChatLink } from "../../features/chat/useChatLink";
import { useChatNotices } from "../../features/chat/useChatNotices";
import { useGatewayLink } from "../../features/drones/useGatewayLink";
import { ChatPanel } from "../chat/ChatPanel";
import { ChatResizer } from "../chat/ChatResizer";
import { FlyPage } from "../fly/FlyPage";
import { DroneMap } from "../map/DroneMap";
import { MissionBuilderPage } from "../missions/MissionBuilderPage";
import { MapTools } from "./MapTools";
import { NavRail } from "./NavRail";
import { NotificationPill } from "./NotificationPill";
import { StopPill } from "./StopPill";

function subscribeToHash(onChange: () => void) {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
}

/**
 * The frame around every page: nav rail, notification pill and one map behind the page's cards. The map
 * lives here so the camera, markers and trails survive switching pages. The chat, when open, takes a
 * column of its own beside the stage, so it covers neither the map nor the commands. Its width lives
 * here too, so closing the chat keeps it.
 */
export function AppShell() {
  const page = pageFromHash(useSyncExternalStore(subscribeToHash, () => window.location.hash));
  const gatewayOnline = useGatewayLink();
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [logOpen, setLogOpen] = useState(true);
  // Only the simulated drones have a chat server today, so there is no default.
  const agentUrl: string | undefined = import.meta.env.VITE_AGENT_URL;
  const [chatOpen, setChatOpen] = useState(false);
  // What the operator last asked for; CSS holds the column within its bounds.
  const [chatWidth, setChatWidth] = useState<number>();
  const sendToChat = useChatLink(agentUrl, useChatNotices(chatOpen));
  const chatConnected = useChatStore((state) => state.connected);

  return (
    <div className="shell" data-page={page} data-chat={chatOpen} style={{ "--chat-requested": chatWidth && `${chatWidth}px` } as CSSProperties}>
      <NavRail
        page={page}
        logOpen={logOpen}
        onToggleLog={() => setLogOpen(!logOpen)}
        chat={agentUrl ? { open: chatOpen, connected: chatConnected, onToggle: () => setChatOpen(!chatOpen) } : undefined}
        gatewayOnline={gatewayOnline}
      />
      <main className="stage">
        <DroneMap onReady={setMap} />
        <MapTools map={map} page={page} />
        <NotificationPill />
        {page === "plan" ? <MissionBuilderPage map={map} /> : <FlyPage logOpen={logOpen} />}
        {agentUrl && chatConnected && <StopPill send={sendToChat} />}
      </main>
      {chatOpen && (
        <>
          <ChatResizer width={chatWidth} onResize={setChatWidth} />
          <ChatPanel send={sendToChat} onClose={() => setChatOpen(false)} />
        </>
      )}
    </div>
  );
}
