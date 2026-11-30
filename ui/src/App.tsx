import { useCallback, useEffect, useState } from "react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { get, post, setUnauthorizedHandler } from "./api";
import { Layout } from "./components/Layout";
import { startMeters, stopMeters } from "./meters";
import { Account } from "./pages/Account";
import { Activity } from "./pages/Activity";
import { Dashboard } from "./pages/Dashboard";
import { Input } from "./pages/Input";
import { Login } from "./pages/Login";
import { Outputs } from "./pages/Outputs";
import { Processing } from "./pages/Processing";
import { Rds } from "./pages/Rds";
import { Stereo } from "./pages/Stereo";
import { AppProvider, useApp } from "./store";

interface AuthState { setup_required: boolean; authenticated: boolean; user: string | null }

function Pages() {
  const { config } = useApp();
  if (!config) return <div className="empty">…</div>;
  return (
    <Routes>
      <Route path="/" element={<Dashboard />} />
      <Route path="/input" element={<Input />} />
      <Route path="/processing" element={<Processing />} />
      <Route path="/stereo" element={<Stereo />} />
      <Route path="/rds" element={<Rds />} />
      <Route path="/outputs" element={<Outputs />} />
      <Route path="/activity" element={<Activity />} />
      <Route path="/account" element={<Account />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}

export function App() {
  const [auth, setAuth] = useState<AuthState | null>(null);
  const refresh = useCallback(() => {
    get<AuthState>("/api/auth/state")
      .then(setAuth)
      .catch(() => setTimeout(refresh, 3000));
  }, []);

  useEffect(() => {
    refresh();
    setUnauthorizedHandler(refresh);
  }, [refresh]);

  useEffect(() => {
    if (auth?.authenticated) startMeters();
    else stopMeters();
  }, [auth?.authenticated]);

  const logout = useCallback(() => {
    post("/api/auth/logout").finally(refresh);
  }, [refresh]);

  if (!auth) return null;
  if (!auth.authenticated) return <Login setup={auth.setup_required} onDone={refresh} />;
  return (
    <BrowserRouter>
      <AppProvider user={auth.user ?? ""} onLogout={logout}>
        <Layout>
          <Pages />
        </Layout>
      </AppProvider>
    </BrowserRouter>
  );
}
