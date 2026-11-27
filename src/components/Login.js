import React, { useState } from "react";
import { apiUrl } from "../api";

function Login({ onLoginSuccess }) {
  const [userId, setUserId] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await fetch(apiUrl("/api/auth/login"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: userId.trim(), password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Invalid credentials");
        return;
      }
      onLoginSuccess(data.token, data.user, data.privateKeys);
    } catch {
      setError("Unable to reach banking server");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="portal-page">
      <header className="portal-header">
        <div className="portal-brand">
          <span className="portal-code">IBSM // NETWORK</span>
          <span className="portal-name">Inter-Branch Secure Messaging</span>
        </div>
        <span className="portal-status">RESTRICTED ACCESS</span>
      </header>

      <main className="portal-main">
        <section className="portal-info">
          <h1>Official Branch Communication Portal</h1>
          <p className="portal-lead">
            Private, authenticated 1-to-1 messaging for inter-branch data inquiries,
            account verification, and signed fund-transfer approvals.
          </p>

          <div className="portal-specs">
            <div className="spec-item">
              <strong>Private Channels</strong>
              <span>Direct 1-to-1 encrypted communication between branch officers</span>
            </div>
            <div className="spec-item">
              <strong>Branch Data Inquiries</strong>
              <span>Request and verify account balances, statements, and KYC status</span>
            </div>
            <div className="spec-item">
              <strong>Transfer Approvals</strong>
              <span>Submit inter-branch fund transfer requests with official sign-off</span>
            </div>
            <div className="spec-item">
              <strong>Access Control</strong>
              <span>Role-based branch accounts with automatic session timeout</span>
            </div>
          </div>
        </section>

        <section className="login-card">
          <div className="login-card-head">
            <h2>Officer Sign In</h2>
            <p className="muted">Enter your assigned branch credentials.</p>
          </div>

          <form onSubmit={handleSubmit}>
            {error && <div className="error-banner">{error}</div>}
            <label htmlFor="login-userid">Officer / Manager ID</label>
            <input
              id="login-userid"
              type="text"
              value={userId}
              onChange={(e) => setUserId(e.target.value)}
              placeholder="e.g. branch_a_officer"
              autoComplete="username"
              required
            />
            <label htmlFor="login-password">Password</label>
            <input
              id="login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter password"
              autoComplete="current-password"
              required
            />
            <button type="submit" disabled={loading}>
              {loading ? "Authenticating..." : "Sign In to Branch Channel"}
            </button>
          </form>
        </section>
      </main>

      <footer className="portal-footer">
        <span>All messages are encrypted before transmission and stored as ciphertext.</span>
        <span>Authorized Bank Personnel Only</span>
      </footer>
    </div>
  );
}

export default Login;
