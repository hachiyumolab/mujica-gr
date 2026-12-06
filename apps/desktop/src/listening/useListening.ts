import { useEffect, useState } from "react";
import { emptyProfile, type Listen, type ListeningProfile } from "./listeningData";
import { loadListens, loadProfile, watchListening } from "./listeningStore";

const EMPTY_PROFILE = emptyProfile();
const EMPTY_LISTENS: Listen[] = [];

export function useListening(scope: string) {
  const [profile, setProfile] = useState<{ scope: string; value: ListeningProfile }>();
  const [history, setHistory] = useState<{ scope: string; value: Listen[] }>();
  const [failedScope, setFailedScope] = useState<string>();
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let active = true;
    const pending = new Map<string, Listen>();
    let historyReady = false;
    function applyProfile(value: ListeningProfile) {
      setProfile((previous) => previous?.scope === scope && previous.value.revision > value.revision ? previous : { scope, value });
    }
    const stop = watchListening((change) => {
      if ("historyReset" in change) {
        active = false;
        setHistory({ scope, value: EMPTY_LISTENS });
        setFailedScope((failed) => failed === scope ? undefined : failed);
        setRevision((n) => n + 1);
        return;
      }
      if (change.scope !== scope) return;
      if ("restored" in change) {
        setRevision((n) => n + 1);
      } else if ("writeFailed" in change) {
        setFailedScope(scope);
      } else if ("profile" in change) {
        applyProfile(change.profile);
      } else if (!historyReady) {
        if (!pending.get(change.listen.id)?.counted) pending.set(change.listen.id, change.listen);
      } else {
        const listen = change.listen;
        setHistory((current) => {
          const rows = current?.scope === scope ? current.value : [];
          if (!listen.counted && rows.some((row) => row.id === listen.id && row.counted)) return current;
          return { scope, value: [...rows.filter((row) => row.id !== listen.id), listen] };
        });
      }
    });
    void loadProfile(scope).then((value) => {
      if (active) applyProfile(value);
    }).catch(() => { if (active) setFailedScope(scope); });
    void loadListens(scope).then((rows) => {
      if (!active) return;
      const merged = new Map(rows.map((row) => [row.id, row]));
      for (const [id, row] of pending) if (!merged.get(id)?.counted) merged.set(id, row);
      historyReady = true;
      setHistory({ scope, value: [...merged.values()] });
    }).catch(() => { if (active) setFailedScope(scope); });
    return () => { active = false; stop(); };
  }, [scope, revision]);

  return {
    profile: profile?.scope === scope ? profile.value : EMPTY_PROFILE,
    listens: history?.scope === scope ? history.value : EMPTY_LISTENS,
    ready: profile?.scope === scope && history?.scope === scope,
    failed: failedScope === scope,
  };
}
