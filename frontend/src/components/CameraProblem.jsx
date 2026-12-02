// The message shown inside a scanner when the camera does not open:
// what went wrong, Retry, Open settings (in the app, when the camera is not
// allowed) and any other way in (Take a photo) passed as children.
import { RefreshCw, Settings } from "lucide-react";
import { canOpenSettings, openSettings } from "@/lib/camera";

export default function CameraProblem({ problem, onRetry, children, testid = "cam" }) {
  return (
    <div className="cam-err" data-testid={`${testid}-problem`}>
      <p style={{ fontSize: 14, color: "#fff", lineHeight: 1.5 }}>{problem.text}</p>
      <div style={{ display: "flex", gap: 10, marginTop: 14, justifyContent: "center", flexWrap: "wrap" }}>
        {problem.blocked && canOpenSettings() && (
          <button type="button" className="btn btn-primary btn-sm" onClick={openSettings} data-testid={`${testid}-settings`}><Settings size={15} /> Open settings</button>
        )}
        <button type="button" className="btn btn-ghost btn-sm" onClick={onRetry} data-testid={`${testid}-retry`}><RefreshCw size={15} /> Retry</button>
        {children}
      </div>
    </div>
  );
}
