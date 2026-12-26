import { useAtomValue } from "@effect/atom-react";
import { getProviderClient } from "@t3tools/client-runtime/provider-clients";
import {
  planProviderInstanceUpdate,
  settleProviderInstanceSave,
  withProviderConfig,
} from "@t3tools/client-runtime/provider-instance-settings";
import {
  deriveProviderSettingsFields,
  nextProviderConfigWithFieldValue,
  readProviderConfigString,
} from "@t3tools/client-runtime/provider-settings-form";
import { threadFollowsConnection } from "@t3tools/client-runtime/state/models";
import { AuthProvidersManageScope, AuthSettingsWriteScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerProvider } from "@t3tools/contracts/server";
import { T, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { usePersistEnvironmentProviderInstanceMutation } from "../../hooks/useSettings";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { environmentThreadShells } from "../../state/threads";
import { SaveMark, useSaveFeedback } from "../settings/SaveFeedback";
import { DraftInput } from "../ui/draft-input";
import { toastManager } from "../ui/toast";

/** The provider's "Auto-compact after" setting, for providers that have one. */
export function AutoCompactField({
  environmentId,
  provider: { instanceId, driver },
  providers,
}: {
  readonly environmentId: EnvironmentId;
  readonly provider: Pick<ServerProvider, "instanceId" | "driver">;
  readonly providers: ReadonlyArray<ServerProvider>;
}) {
  const gt = useGT();
  const m = useMessages();
  const inputId = useId();
  const [invalid, setInvalid] = useState(false);
  const feedback = useSaveFeedback();
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const persist = usePersistEnvironmentProviderInstanceMutation(environmentId);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const threads = useAtomValue(environmentThreadShells.threadShellsAtom);
  const definition = getProviderClient(driver);
  const field = definition
    ? deriveProviderSettingsFields(definition, undefined, m).find(
        ({ key }) => key === "autoCompactWindow",
      )
    : undefined;
  // Saving over settings that have not loaded would drop the rest of the provider's config.
  if (!canManage || !settings || !field) return null;

  // The server restarts a provider whose config changes, which ends its running turns.
  const locked = threads.some(
    (thread) =>
      thread.environmentId === environmentId &&
      thread.providerInstanceId === instanceId &&
      threadFollowsConnection(thread),
  );
  const instance = settings.providerInstances?.[instanceId] ?? { driver };

  const save = async (text: string) => {
    const { patch, providerInstanceMutation } = planProviderInstanceUpdate({
      settings,
      providers,
      instanceId,
      previous: instance,
      next: withProviderConfig(
        instance,
        nextProviderConfigWithFieldValue(instance.config, field, text),
      ),
      canWriteSettings: readEnvironmentScope(environmentId, AuthSettingsWriteScope),
    });
    const result = settleProviderInstanceSave(
      await persist(providerInstanceMutation, patch),
      providerInstanceMutation,
      m,
    );
    if (!result.saved && result.error !== null) {
      toastManager.add({
        type: "error",
        title: gt`Could not save provider settings`,
        description: result.error,
      });
    }
    return result.saved;
  };

  return (
    <div className="flex flex-col gap-1.5">
      <div className="font-medium">
        <label htmlFor={inputId}>{field.label}</label>
        <SaveMark status={feedback.status} />
      </div>
      <DraftInput
        // Remounted when an agent starts, so a half-typed value cannot look saved.
        key={String(locked)}
        id={inputId}
        size="sm"
        inputMode="numeric"
        value={readProviderConfigString(instance.config, field.key)}
        placeholder={field.placeholder}
        disabled={locked}
        aria-describedby={`${inputId}-note`}
        aria-invalid={invalid || undefined}
        onCommit={(text) => {
          const rejected = text.trim() !== "" && field.accepts?.(text) === false;
          setInvalid(rejected);
          if (!rejected) feedback.track(save(text));
        }}
      />
      <p id={`${inputId}-note`} className="text-2xs text-muted-foreground">
        {locked ? (
          <T>Locked while an agent is running, because saving would stop it.</T>
        ) : (
          field.description
        )}
      </p>
      {invalid ? (
        <p role="alert" className="text-2xs text-destructive">
          <T>Enter a valid value. It was not saved.</T>
        </p>
      ) : null}
    </div>
  );
}
