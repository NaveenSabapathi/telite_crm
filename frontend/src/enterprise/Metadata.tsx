import { useEffect, useState } from "react";
import { get, patch } from "../features/client";
import { useEnterprise, type Run, human } from "./shared";
import { CustomFieldInputs } from "./Organization";
export function MetadataEditor({
  entity,
  id,
  run,
  onSaved,
}: {
  entity: string;
  id: string;
  run: Run;
  onSaved?: () => Promise<void>;
}) {
  const { config } = useEnterprise();
  const specs = config?.custom_fields[entity] || {};
  const enabled =
    config?.permissions?.manage_enterprise && Object.keys(specs).length > 0;
  const [data, setData] = useState<any>(null),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    if (enabled)
      get(`/metadata/${entity}/${id}`)
        .then((result) => {
          if (active) {
            setData(result);
            setError("");
          }
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    return () => {
      active = false;
    };
  }, [entity, id, enabled, config?.version]);
  if (!enabled) return null;
  return (
    <section className="panel form-panel">
      <h3>{human(entity)} · custom fields</h3>
      {error && (
        <p role="alert" className="error">
          {error}
        </p>
      )}
      {data && (
        <form
          key={id + ":" + data.version}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void run(async () => {
              await patch(
                `/metadata/${entity}/${id}`,
                { values: JSON.parse(String(f.get("metadata"))) },
                data.version,
              );
              setData(await get(`/metadata/${entity}/${id}`));
              if (onSaved) await onSaved();
            });
          }}
        >
          <CustomFieldInputs specs={specs} values={data.values} />
          <button>Save {entity} custom fields</button>
        </form>
      )}
    </section>
  );
}
