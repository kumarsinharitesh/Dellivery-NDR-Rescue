import { useCallback, useEffect, useState } from "react";
import { Save } from "lucide-react";
import { OpsLayout } from "../layouts/OpsLayout";
import { useOpsAuth } from "../context/OpsAuthContext";
import { useToast } from "../context/ToastContext";
import { apiClient } from "../services/api";
import type { BrandConfigRow } from "../types/api";
import { Button } from "../components/ui/Button";
import { Field, Input, Select } from "../components/ui/FormControls";
import { Badge, Card, ErrorState } from "../components/ui/Surface";

export function OpsBrandsPage() {
  const { token, user } = useOpsAuth();
  const { pushToast } = useToast();
  const [brands, setBrands] = useState<BrandConfigRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const canEdit = user?.role === "admin" || user?.role === "ops_lead";

  const loadBrands = useCallback(async () => {
    if (!token) return;
    try {
      const res = await apiClient.listBrands(token);
      setBrands(res.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load brand configs");
    }
  }, [token]);

  useEffect(() => {
    void loadBrands();
  }, [loadBrands]);

  const handleSave = async (brand: BrandConfigRow) => {
    if (!token) return;
    try {
      await apiClient.updateBrand(token, brand.id, {
        brandTone: brand.brandTone,
        reminderDelayMinutes: brand.reminderDelayMinutes,
        reminderChannel: brand.reminderChannel,
        voiceFallbackEnabled: brand.voiceFallbackEnabled,
        allowPrepaidSwitch: brand.allowPrepaidSwitch,
        allowAddressUpdate: brand.allowAddressUpdate,
        voiceSpeakerTamil: brand.voiceSpeakerTamil,
      });
      pushToast({ title: `Saved ${brand.displayName}`, tone: "success" });
      await loadBrands();
    } catch (err) {
      pushToast({
        title: "Save failed",
        description: err instanceof Error ? err.message : "Insufficient permissions",
        tone: "error",
      });
    }
  };

  return (
    <OpsLayout>
      <div className="space-y-5">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-ink">Brand Configuration</h1>
          <p className="mt-1 text-sm text-ink-muted">
            Global safety and telecom compliance always override brand-level preferences.
          </p>
        </div>

        {error && <ErrorState message={error} onRetry={() => void loadBrands()} />}

        {brands.length === 0 ? (
          <Card className="py-12 text-center text-xs text-ink-muted">
            No BrandConfig records exist yet. Create brands in PostgreSQL to configure tone,
            reminders, and voice profiles.
          </Card>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            {brands.map((b, idx) => (
              <Card key={b.id} className="space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-sm font-semibold text-ink">{b.displayName}</h2>
                    <p className="font-mono text-[11px] text-ink-muted">{b.brandCode}</p>
                  </div>
                  <Badge tone={b.isActive ? "jade" : "neutral"}>
                    {b.isActive ? "Active" : "Inactive"}
                  </Badge>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Brand Tone">
                    <Input
                      disabled={!canEdit}
                      value={b.brandTone}
                      onChange={(e) => {
                        const next = [...brands];
                        next[idx] = { ...b, brandTone: e.target.value };
                        setBrands(next);
                      }}
                    />
                  </Field>
                  <Field label="Reminder Delay (min)">
                    <Input
                      type="number"
                      min={5}
                      max={1440}
                      disabled={!canEdit}
                      value={b.reminderDelayMinutes ?? ""}
                      placeholder="Unconfigured"
                      onChange={(e) => {
                        const next = [...brands];
                        next[idx] = {
                          ...b,
                          reminderDelayMinutes: e.target.value ? Number(e.target.value) : null,
                        };
                        setBrands(next);
                      }}
                    />
                  </Field>
                  <Field label="Reminder Channel">
                    <Select
                      disabled={!canEdit}
                      value={b.reminderChannel}
                      onChange={(e) => {
                        const next = [...brands];
                        next[idx] = { ...b, reminderChannel: e.target.value };
                        setBrands(next);
                      }}
                      options={[
                        { value: "CHAT", label: "Chat" },
                        { value: "VOICE", label: "Voice (if compliant)" },
                      ]}
                    />
                  </Field>
                  <Field label="Tamil Speaker ID">
                    <Input
                      disabled={!canEdit}
                      value={b.voiceSpeakerTamil ?? ""}
                      placeholder="Select from Bulbul catalogue"
                      onChange={(e) => {
                        const next = [...brands];
                        next[idx] = { ...b, voiceSpeakerTamil: e.target.value || null };
                        setBrands(next);
                      }}
                    />
                  </Field>
                </div>

                {canEdit && (
                  <Button size="sm" onClick={() => void handleSave(b)}>
                    <Save className="h-3.5 w-3.5" />
                    Save Changes
                  </Button>
                )}
              </Card>
            ))}
          </div>
        )}
      </div>
    </OpsLayout>
  );
}
