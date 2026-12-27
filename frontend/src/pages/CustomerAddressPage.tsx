import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, CheckCircle2, Lock, MapPin } from "lucide-react";
import { CustomerLayout } from "../layouts/CustomerLayout";
import { Button } from "../components/ui/Button";
import { Field, Input } from "../components/ui/FormControls";
import { Card, ErrorState } from "../components/ui/Surface";
import { apiClient, ApiClientError } from "../services/api";

export function CustomerAddressPage() {
  const { conversationToken } = useParams<{ conversationToken: string }>();
  const navigate = useNavigate();
  const [line1, setLine1] = useState("");
  const [landmark, setLandmark] = useState("");
  const [city, setCity] = useState("");
  const [pincode, setPincode] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [verified, setVerified] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!conversationToken) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiClient.submitSecureAddress(conversationToken, {
        line1: line1.trim(),
        landmark: landmark.trim(),
        city: city.trim(),
        pincode: pincode.trim(),
      });
      if (!res.accepted) {
        setError(res.message ?? "This pincode is invalid or not serviceable.");
        return;
      }
      setVerified(true);
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 401) {
        setError(
          "This secure delivery link is invalid or has expired. Please use the latest link sent to your phone.",
        );
      } else {
        setError(err instanceof Error ? err.message : "Could not verify pincode right now.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <CustomerLayout>
      <div className="space-y-4">
        <Link
          to={`/chat/${conversationToken ?? ""}`}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-ink-soft hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to conversation
        </Link>

        <Card className="space-y-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-control bg-jade-soft text-jade-dark">
              <MapPin className="h-4 w-4" />
            </div>
            <div>
              <h1 className="text-base font-semibold text-ink">Secure Address Correction</h1>
              <p className="mt-0.5 text-xs text-ink-muted">
                Your address is encrypted directly on Dellivery servers and never shared with the
                AI model.
              </p>
            </div>
          </div>

          {error && <ErrorState title="Validation needed" message={error} />}

          {verified ? (
            <div className="space-y-4 rounded-card border border-jade/30 bg-jade-soft p-4">
              <div className="flex items-center gap-2 text-sm font-semibold text-jade-dark">
                <CheckCircle2 className="h-4 w-4" />
                Pincode verified serviceable
              </div>
              <p className="text-xs text-ink-soft">
                Return to your conversation to review and explicitly confirm the updated address.
              </p>
              <Button size="sm" onClick={() => navigate(`/chat/${conversationToken ?? ""}`)}>
                Return to confirm
              </Button>
            </div>
          ) : (
            <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
              <Field
                label="House / Flat & Street Address"
                htmlFor="addr-line1"
                hint="Include house number, building name, and area."
              >
                <Input
                  id="addr-line1"
                  required
                  minLength={5}
                  value={line1}
                  onChange={(e) => setLine1(e.target.value)}
                  placeholder="e.g. Flat 302, Shanti Apartments, Sector 21"
                />
              </Field>
              <Field label="Landmark" htmlFor="addr-landmark">
                <Input
                  id="addr-landmark"
                  required
                  minLength={2}
                  value={landmark}
                  onChange={(e) => setLandmark(e.target.value)}
                  placeholder="e.g. Near SBI ATM"
                />
              </Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="City" htmlFor="addr-city">
                  <Input
                    id="addr-city"
                    required
                    minLength={2}
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="e.g. Mumbai"
                  />
                </Field>
                <Field
                  label="6-Digit Pincode"
                  htmlFor="addr-pincode"
                  hint="Verified directly with Dellivery serviceability."
                >
                  <Input
                    id="addr-pincode"
                    required
                    pattern="[1-9][0-9]{5}"
                    maxLength={6}
                    inputMode="numeric"
                    value={pincode}
                    onChange={(e) => setPincode(e.target.value.replace(/\D/g, ""))}
                    placeholder="e.g. 400013"
                  />
                </Field>
              </div>
              <Button type="submit" disabled={submitting} className="w-full">
                <Lock className="h-4 w-4" />
                {submitting ? "Verifying pincode..." : "Verify & Save Address"}
              </Button>
            </form>
          )}
        </Card>
      </div>
    </CustomerLayout>
  );
}
