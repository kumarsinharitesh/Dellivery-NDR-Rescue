import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { OpsAuthProvider } from "./context/OpsAuthContext";
import { ToastProvider } from "./context/ToastContext";
import { CustomerAddressPage } from "./pages/CustomerAddressPage";
import { CustomerChatPage } from "./pages/CustomerChatPage";
import { HomePage } from "./pages/HomePage";
import { OpsAnalyticsPage } from "./pages/OpsAnalyticsPage";
import { OpsBrandsPage } from "./pages/OpsBrandsPage";
import { OpsConversationsPage } from "./pages/OpsConversationsPage";
import { OpsHandoverPage } from "./pages/OpsHandoverPage";
import { OpsNdrPage } from "./pages/OpsNdrPage";
import { OpsOverviewPage } from "./pages/OpsOverviewPage";
import { OpsSettingsPage } from "./pages/OpsSettingsPage";
import { OpsVoicePage } from "./pages/OpsVoicePage";

export function App() {
  return (
    <ToastProvider>
      <OpsAuthProvider>
        <BrowserRouter>
          <Routes>
            {/* Customer experience */}
            <Route path="/" element={<HomePage />} />
            <Route path="/chat/:conversationToken" element={<CustomerChatPage />} />
            <Route path="/chat/:conversationToken/address" element={<CustomerAddressPage />} />

            {/* Operations console */}
            <Route path="/ops" element={<OpsOverviewPage />} />
            <Route path="/ops/ndr" element={<OpsNdrPage />} />
            <Route path="/ops/conversations" element={<OpsConversationsPage />} />
            <Route path="/ops/voice" element={<OpsVoicePage />} />
            <Route path="/ops/handover" element={<OpsHandoverPage />} />
            <Route path="/ops/analytics" element={<OpsAnalyticsPage />} />
            <Route path="/ops/brands" element={<OpsBrandsPage />} />
            <Route path="/ops/settings" element={<OpsSettingsPage />} />

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </OpsAuthProvider>
    </ToastProvider>
  );
}
