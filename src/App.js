import React, { useState, useEffect } from "react";
import Login from "./components/Login";
import BankingWorkspace from "./components/BankingWorkspace";
import { apiUrl } from "./api";
import "./App.scss";

function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem("bank_token") || "");
  const [user, setUser] = useState(null);
  const [privateKeys, setPrivateKeys] = useState(null);
  const [checking, setChecking] = useState(Boolean(token));

  useEffect(() => {
    if (!token) {
      setChecking(false);
      return;
    }
    fetch(apiUrl("/api/auth/me"), {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data) => {
        setUser(data.user);
        setPrivateKeys(data.privateKeys);
      })
      .catch(() => {
        sessionStorage.removeItem("bank_token");
        setToken("");
        setUser(null);
        setPrivateKeys(null);
      })
      .finally(() => setChecking(false));
  }, [token]);

  const handleLoginSuccess = (newToken, newUser, newPrivateKeys) => {
    sessionStorage.setItem("bank_token", newToken);
    setToken(newToken);
    setUser(newUser);
    setPrivateKeys(newPrivateKeys);
  };

  const handleLogout = async () => {
    if (token) {
      await fetch(apiUrl("/api/auth/logout"), {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
      }).catch(() => {});
    }
    sessionStorage.removeItem("bank_token");
    setToken("");
    setUser(null);
    setPrivateKeys(null);
  };

  if (checking) {
    return (
      <div className="App">
        <div className="loading-box">Verifying session...</div>
      </div>
    );
  }

  return (
    <div className="App">
      {user && privateKeys ? (
        <BankingWorkspace
          token={token}
          user={user}
          privateKeys={privateKeys}
          onLogout={handleLogout}
        />
      ) : (
        <Login onLoginSuccess={handleLoginSuccess} />
      )}
    </div>
  );
}

export default App;
