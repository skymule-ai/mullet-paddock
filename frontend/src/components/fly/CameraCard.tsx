import { useEffect, useState } from "react";

import { Card } from "../ui/Card";

/** How long to wait after each outcome. The drones send 5 pictures a second. */
const NEXT_REQUEST_MS = { shown: 100, failed: 1000, loading: 3000 } as const;

interface CameraCardProps {
  /** Server of `/frames/<drone>.jpg`, the drone's latest picture. */
  baseUrl: string;
  droneId: string;
}

/**
 * Live picture from the drone's camera, one JPEG after another. The server refuses to send an old
 * picture, and one that does not arrive in time is taken down, so what shows is always current.
 * Mount it with `key={droneId}`, so that one drone's picture never shows under another's name.
 */
export function CameraCard({ baseUrl, droneId }: CameraCardProps) {
  const [request, setRequest] = useState<{ id: number; outcome: keyof typeof NEXT_REQUEST_MS }>({ id: 0, outcome: "loading" });
  const [live, setLive] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (request.outcome === "loading") setLive(false);
      setRequest({ id: request.id + 1, outcome: "loading" });
    }, NEXT_REQUEST_MS[request.outcome]);
    return () => clearTimeout(timer);
  }, [request]);

  function finish(outcome: "shown" | "failed") {
    setLive(outcome === "shown");
    setRequest({ id: request.id, outcome });
  }

  return (
    <Card title="Camera" label="Drone camera">
      <div className="camera-view">
        <img
          src={`${baseUrl}/frames/${droneId}.jpg?request=${request.id}`}
          alt={`Live view from ${droneId}`}
          hidden={!live}
          onLoad={() => finish("shown")}
          onError={() => finish("failed")}
        />
        {!live && <p>No video</p>}
      </div>
    </Card>
  );
}
