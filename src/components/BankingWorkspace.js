import React, { useState, useEffect, useRef, useCallback } from "react";
import io from "socket.io-client";
import { API_BASE, apiUrl } from "../api";
import { computeSharedSecret, deriveSessionKeys } from "../crypto/diffieHellman";
import { ReplayGuard, sealEnvelope, openEnvelope } from "../crypto/envelope";

function BankingWorkspace({ token, user, privateKeys, onLogout }) {
  const [peers, setPeers] = useState([]);
  const [selectedPeer, setSelectedPeer] = useState(null);

  const [messages, setMessages] = useState([]);
  const [selectedMsg, setSelectedMsg] = useState(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [error, setError] = useState("");

  // Composer state
  const [mode, setMode] = useState("CHAT"); // CHAT | DATA_REQUEST | TRANSFER_REQUEST
  const [chatText, setChatText] = useState("");
  const [queryType, setQueryType] = useState("BALANCE");
  const [accountId, setAccountId] = useState("ACC-1001");
  const [fromAccount, setFromAccount] = useState("ACC-2002");
  const [toAccount, setToAccount] = useState("ACC-1001");
  const [amount, setAmount] = useState("25000");
  const [reference, setReference] = useState("REF-1001");

  const replayGuardRef = useRef(new ReplayGuard());
  const seqRef = useRef(0);
  const messagesEndRef = useRef(null);

  useEffect(() => {
    if (messagesEndRef.current) {
      messagesEndRef.current.scrollIntoView({ behavior: "smooth" });
    }
  }, [messages]);

  const getPairKeys = useCallback(
    (peerObj) => {
      if (!peerObj || !peerObj.dhPublicKey || !privateKeys?.dhPrivateKey) return null;
      const convId = [user.userId, peerObj.userId].sort().join("::");
      const shared = computeSharedSecret(peerObj.dhPublicKey, privateKeys.dhPrivateKey);
      return deriveSessionKeys(shared, convId);
    },
    [user.userId, privateKeys]
  );

  const loadPeers = useCallback(async () => {
    const res = await fetch(apiUrl("/api/users/peers"), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = await res.json();
      setPeers(data.peers || []);
    }
  }, [token]);

  useEffect(() => {
    loadPeers();
    const id = setInterval(loadPeers, 10000);
    return () => clearInterval(id);
  }, [loadPeers]);

  const decryptEnvelopeForPeer = useCallback(
    (env, peerObj, useReplayGuard = false) => {
      const keys = getPairKeys(peerObj);
      if (!keys) {
        return {
          ...env,
          plaintext: "[Unable to derive session key]",
          verified: false,
          verifyReason: "Missing peer public key",
        };
      }
      const senderPub =
        env.senderId === user.userId ? user.elgamalPublicKey : peerObj.elgamalPublicKey;
      const res = openEnvelope(env, {
        encKey: keys.encKey,
        macKey: keys.macKey,
        senderPublicKey: senderPub,
        replayGuard: useReplayGuard ? replayGuardRef.current : null,
      });
      return {
        ...env,
        plaintext: res.ok ? res.plaintext : `[REJECTED: ${res.reason}]`,
        verified: res.ok,
        verifyReason: res.ok ? "CBC-MAC & ElGamal signature verified" : res.reason,
      };
    },
    [user.userId, user.elgamalPublicKey, getPairKeys]
  );

  const loadConversation = useCallback(
    async (peerObj) => {
      if (!peerObj) return;
      setError("");
      const msgRes = await fetch(
        apiUrl(`/api/conversations/${encodeURIComponent(peerObj.userId)}/messages`),
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (msgRes.ok) {
        const { messages: rawMsgs } = await msgRes.json();
        const decrypted = (rawMsgs || []).map((m) => decryptEnvelopeForPeer(m, peerObj, false));
        setMessages(decrypted);
        if (decrypted.length > 0) {
          setSelectedMsg((prev) =>
            prev
              ? decrypted.find((d) => d.id === prev.id) || decrypted[decrypted.length - 1]
              : decrypted[decrypted.length - 1]
          );
        } else {
          setSelectedMsg(null);
        }
      }
    },
    [token, decryptEnvelopeForPeer]
  );

  useEffect(() => {
    if (selectedPeer) {
      loadConversation(selectedPeer);
    }
  }, [selectedPeer, loadConversation]);

  useEffect(() => {
    const socket = io(API_BASE || "/", {
      auth: { token },
    });

    socket.on("private:message", (env) => {
      if (
        selectedPeer &&
        (env.senderId === selectedPeer.userId || env.recipientId === selectedPeer.userId)
      ) {
        const dec = decryptEnvelopeForPeer(env, selectedPeer, env.senderId !== user.userId);
        setMessages((prev) => {
          if (prev.some((x) => x.id === dec.id)) return prev;
          return [...prev, dec];
        });
        setSelectedMsg(dec);
      }
    });

    return () => socket.disconnect();
  }, [token, selectedPeer, user.userId, decryptEnvelopeForPeer]);

  const sendEnvelope = async (msgType, payloadObjOrStr) => {
    if (!selectedPeer) return;
    const keys = getPairKeys(selectedPeer);
    if (!keys) {
      setError("Unable to derive encryption key for this peer.");
      return;
    }

    const plaintext =
      typeof payloadObjOrStr === "string"
        ? payloadObjOrStr
        : JSON.stringify(payloadObjOrStr);

    seqRef.current += 1;
    const env = sealEnvelope({
      plaintext,
      senderId: user.userId,
      recipientId: selectedPeer.userId,
      senderBranch: user.branchId,
      recipientBranch: selectedPeer.branchId,
      msgType,
      seq: seqRef.current,
      encKey: keys.encKey,
      macKey: keys.macKey,
      signingPrivateKey: privateKeys.elgamalPrivateKey,
    });

    const res = await fetch(
      apiUrl(`/api/conversations/${encodeURIComponent(selectedPeer.userId)}/messages`),
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(env),
      }
    );
    if (!res.ok) {
      const data = await res.json();
      setError(data.error || "Failed to send message");
    }
  };

  const handleSend = async (e) => {
    e.preventDefault();
    setError("");
    if (mode === "CHAT") {
      if (!chatText.trim()) return;
      await sendEnvelope("CHAT", chatText.trim());
      setChatText("");
    } else if (mode === "DATA_REQUEST") {
      await sendEnvelope("DATA_REQUEST", { queryType, accountId: accountId.trim() });
    } else if (mode === "TRANSFER_REQUEST") {
      await sendEnvelope("TRANSFER_REQUEST", {
        fromAccount: fromAccount.trim(),
        toAccount: toAccount.trim(),
        amount: Number(amount) || 0,
        reference: reference.trim(),
      });
      setReference(`REF-${Math.floor(1000 + Math.random() * 9000)}`);
    }
  };

  const handleDataDecision = async (requestId, reqPayload, decision) => {
    if (decision === "REJECTED") {
      await sendEnvelope("DATA_RESPONSE", {
        requestId,
        decision: "REJECTED",
        queryType: reqPayload.queryType,
        accountId: reqPayload.accountId,
        decidedBy: user.userId,
        branchId: user.branchId,
      });
      return;
    }

    const res = await fetch(apiUrl(`/api/accounts/${encodeURIComponent(reqPayload.accountId)}`), {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const d = await res.json();
      setError(d.error || "Cannot fetch branch account");
      return;
    }
    const { account } = await res.json();
    let reply;
    if (reqPayload.queryType === "BALANCE") {
      reply = {
        requestId,
        decision: "ACCEPTED",
        queryType: "BALANCE",
        accountId: account.accountId,
        holder: account.holder,
        balance: account.balance,
        currency: account.currency,
      };
    } else if (reqPayload.queryType === "HISTORY") {
      reply = {
        requestId,
        decision: "ACCEPTED",
        queryType: "HISTORY",
        accountId: account.accountId,
        transactions: account.transactions,
      };
    } else {
      reply = {
        requestId,
        decision: "ACCEPTED",
        queryType: "KYC",
        accountId: account.accountId,
        holder: account.holder,
        kycStatus: account.kycStatus,
      };
    }
    await sendEnvelope("DATA_RESPONSE", reply);
  };

  const handleTransferDecision = async (requestId, reqPayload, decision) => {
    await sendEnvelope("TRANSFER_RESPONSE", {
      requestId,
      reference: reqPayload.reference,
      amount: reqPayload.amount,
      decision,
      decidedBy: user.userId,
      branchId: user.branchId,
    });
  };

  const getRequestResolution = (reqMsg, parsedReq) => {
    if (!parsedReq) return null;
    if (reqMsg.msgType === "TRANSFER_REQUEST") {
      const match = messages.find((other) => {
        if (other.msgType !== "TRANSFER_RESPONSE" || !other.verified) return false;
        try {
          const p = JSON.parse(other.plaintext);
          if (p.requestId) return p.requestId === reqMsg.id;
          return (
            other.timestamp >= reqMsg.timestamp &&
            parsedReq.reference &&
            p.reference === parsedReq.reference
          );
        } catch {
          return false;
        }
      });
      if (match) return JSON.parse(match.plaintext).decision;
    }
    if (reqMsg.msgType === "DATA_REQUEST") {
      const match = messages.find((other) => {
        if (other.msgType !== "DATA_RESPONSE" || !other.verified) return false;
        try {
          return JSON.parse(other.plaintext).requestId === reqMsg.id;
        } catch {
          return false;
        }
      });
      if (match) {
        const p = JSON.parse(match.plaintext);
        return p.decision || "ACCEPTED";
      }
    }
    return null;
  };

  const formatMessageContent = (m, parsed) => {
    if (!parsed) return m.plaintext;
    if (m.msgType === "DATA_REQUEST") {
      return `Data Request: ${parsed.queryType} for Account ${parsed.accountId}`;
    }
    if (m.msgType === "DATA_RESPONSE") {
      if (parsed.decision === "REJECTED") {
        return `Data Request (${parsed.queryType} for ${parsed.accountId}): REJECTED by ${parsed.decidedBy} (${parsed.branchId})`;
      }
      if (parsed.queryType === "BALANCE") {
        return `Account ${parsed.accountId} (${parsed.holder}) — Balance: ${parsed.currency} ${parsed.balance.toLocaleString()}`;
      }
      if (parsed.queryType === "KYC") {
        return `Account ${parsed.accountId} (${parsed.holder}) — KYC Status: ${parsed.kycStatus}`;
      }
      if (parsed.queryType === "HISTORY") {
        return (
          `Transactions for ${parsed.accountId}:\n` +
          (parsed.transactions || [])
            .map((t) => `• ${t.date} | ${t.type} ${t.amount} | ${t.note}`)
            .join("\n")
        );
      }
    }
    if (m.msgType === "TRANSFER_REQUEST") {
      return `Transfer Request (${parsed.reference}): ${parsed.fromAccount} → ${parsed.toAccount} | Amount: INR ${Number(parsed.amount).toLocaleString()}`;
    }
    if (m.msgType === "TRANSFER_RESPONSE") {
      return `Transfer ${parsed.reference}: ${parsed.decision} by ${parsed.decidedBy} (${parsed.branchId})`;
    }
    return m.plaintext;
  };

  const channelReady = Boolean(selectedPeer && getPairKeys(selectedPeer));

  return (
    <div className="workspace">
      <header className="topbar">
        <div className="topbar-title">
          <strong>INTER-BANK SECURE MESSAGING</strong>
          <span className="user-badge">
            {user.userId} · {user.branchId} · {user.role.toUpperCase()}
          </span>
        </div>
        <div className="topbar-actions">
          <button
            type="button"
            className={inspectorOpen ? "btn-primary" : "btn-outline"}
            onClick={() => setInspectorOpen((v) => !v)}
          >
            {inspectorOpen ? "Hide Encryption Panel" : "Show Encryption Panel"}
          </button>
          <button type="button" className="btn-outline" onClick={onLogout}>
            Sign Out
          </button>
        </div>
      </header>

      <div className={`main-grid ${inspectorOpen ? "with-inspector" : ""}`}>
        <aside className="peer-sidebar">
          <h4>Branch Directory</h4>
          {peers.length === 0 ? (
            <p className="muted">No other branch users found.</p>
          ) : (
            peers.map((p) => (
              <button
                key={p.userId}
                type="button"
                className={`peer-btn ${
                  selectedPeer && selectedPeer.userId === p.userId ? "active" : ""
                }`}
                onClick={() => setSelectedPeer(p)}
              >
                <div className="peer-name">{p.userId}</div>
                <small>
                  {p.branchId} · {p.role}
                </small>
              </button>
            ))
          )}
        </aside>

        <section className="chat-pane">
          {!selectedPeer ? (
            <div className="empty-state">
              Select a branch officer or manager from the directory to open a private encrypted channel.
            </div>
          ) : (
            <>
              <div className="conv-header">
                <div>
                  <strong>{selectedPeer.userId}</strong>{" "}
                  <span className="muted">({selectedPeer.branchId})</span>
                </div>
                <span className={`status-pill ${channelReady ? "ready" : "pending"}`}>
                  {channelReady ? "AES-128-CBC · E2E Encrypted" : "Key Unavailable (Re-login)"}
                </span>
              </div>

              {error && <div className="error-banner">{error}</div>}

              <div className="messages-list">
                {messages.map((m) => {
                  let parsed = null;
                  try {
                    parsed = JSON.parse(m.plaintext);
                  } catch {
                    parsed = null;
                  }
                  const isIncoming = m.senderId !== user.userId;
                  const resolution = getRequestResolution(m, parsed);

                  return (
                    <div
                      key={m.id}
                      className={`msg-item ${isIncoming ? "in" : "out"} ${
                        selectedMsg && selectedMsg.id === m.id ? "selected" : ""
                      }`}
                      onClick={() => {
                        setSelectedMsg(m);
                        setInspectorOpen(true);
                      }}
                    >
                      <div className="msg-meta">
                        <span>
                          {isIncoming ? `${m.senderId} · ` : "You · "}
                          {m.msgType}
                        </span>
                        <span className={m.verified ? "ok-txt" : "bad-txt"}>
                          {m.timestamp
                            ? new Date(m.timestamp).toLocaleTimeString([], {
                                hour: "2-digit",
                                minute: "2-digit",
                              }) + " · "
                            : ""}
                          {m.verified ? "VERIFIED" : "FAILED"}
                        </span>
                      </div>
                      <div className="msg-text">{formatMessageContent(m, parsed)}</div>

                      {isIncoming && m.verified && m.msgType === "DATA_REQUEST" && parsed && (
                        resolution ? (
                          <div className={`resolved-tag ${resolution.toLowerCase()}`}>
                            Decision: {resolution}
                          </div>
                        ) : (
                          <div className="inline-actions">
                            <button
                              type="button"
                              className="inline-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDataDecision(m.id, parsed, "ACCEPTED");
                              }}
                            >
                              Accept &amp; Send Data
                            </button>
                            <button
                              type="button"
                              className="inline-btn reject"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDataDecision(m.id, parsed, "REJECTED");
                              }}
                            >
                              Reject Request
                            </button>
                          </div>
                        )
                      )}

                      {isIncoming && m.verified && m.msgType === "TRANSFER_REQUEST" && parsed && (
                        resolution ? (
                          <div className={`resolved-tag ${resolution.toLowerCase()}`}>
                            Decision: {resolution}
                          </div>
                        ) : (
                          <div className="inline-actions">
                            <button
                              type="button"
                              className="inline-btn"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleTransferDecision(m.id, parsed, "ACCEPTED");
                              }}
                            >
                              Accept Transfer
                            </button>
                            <button
                              type="button"
                              className="inline-btn reject"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleTransferDecision(m.id, parsed, "REJECTED");
                              }}
                            >
                              Reject Transfer
                            </button>
                          </div>
                        )
                      )}
                    </div>
                  );
                })}
                <div ref={messagesEndRef} />
              </div>

              <div className="composer-box">
                <div className="mode-tabs">
                  <button
                    type="button"
                    className={mode === "CHAT" ? "active" : ""}
                    onClick={() => setMode("CHAT")}
                  >
                    Chat
                  </button>
                  <button
                    type="button"
                    className={mode === "DATA_REQUEST" ? "active" : ""}
                    onClick={() => setMode("DATA_REQUEST")}
                  >
                    Request Data
                  </button>
                  <button
                    type="button"
                    className={mode === "TRANSFER_REQUEST" ? "active" : ""}
                    onClick={() => setMode("TRANSFER_REQUEST")}
                  >
                    Fund Transfer
                  </button>
                </div>

                <form className="composer-form" onSubmit={handleSend}>
                  {mode === "CHAT" && (
                    <>
                      <input
                        type="text"
                        value={chatText}
                        onChange={(e) => setChatText(e.target.value)}
                        placeholder="Type message..."
                      />
                      <button type="submit" disabled={!channelReady}>
                        Send
                      </button>
                    </>
                  )}
                  {mode === "DATA_REQUEST" && (
                    <>
                      <select value={queryType} onChange={(e) => setQueryType(e.target.value)}>
                        <option value="BALANCE">Account Balance</option>
                        <option value="HISTORY">Transaction Summary</option>
                        <option value="KYC">KYC Status</option>
                      </select>
                      <input
                        type="text"
                        value={accountId}
                        onChange={(e) => setAccountId(e.target.value)}
                        placeholder="Account ID"
                      />
                      <button type="submit" disabled={!channelReady}>
                        Request Data
                      </button>
                    </>
                  )}
                  {mode === "TRANSFER_REQUEST" && (
                    <>
                      <input
                        type="text"
                        value={fromAccount}
                        onChange={(e) => setFromAccount(e.target.value)}
                        placeholder="From Account"
                      />
                      <input
                        type="text"
                        value={toAccount}
                        onChange={(e) => setToAccount(e.target.value)}
                        placeholder="To Account"
                      />
                      <input
                        type="number"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        placeholder="Amount"
                      />
                      <input
                        type="text"
                        value={reference}
                        onChange={(e) => setReference(e.target.value)}
                        placeholder="Reference"
                      />
                      <button type="submit" disabled={!channelReady}>
                        Send Transfer Request
                      </button>
                    </>
                  )}
                </form>
              </div>
            </>
          )}
        </section>

        {inspectorOpen && (
          <aside className="inspector-pane">
            <div className="inspector-head">
              <h4>Encryption &amp; Verification</h4>
              <button type="button" className="close-btn" onClick={() => setInspectorOpen(false)}>
                Hide
              </button>
            </div>
            {!selectedMsg ? (
              <p className="muted">
                Click any message in the conversation to inspect its plaintext, wire ciphertext, and verification result.
              </p>
            ) : (
              <div className="inspect-fields">
                <label>Decrypted Plaintext</label>
                <pre>{selectedMsg.plaintext}</pre>

                <label>Ciphertext (AES-128-CBC on the wire)</label>
                <pre>{selectedMsg.ciphertextHex}</pre>

                <label>Integrity &amp; Signature Check</label>
                <div className={`check-result ${selectedMsg.verified ? "pass" : "fail"}`}>
                  {selectedMsg.verified ? "PASSED" : "FAILED"} — {selectedMsg.verifyReason}
                </div>
              </div>
            )}
          </aside>
        )}
      </div>
    </div>
  );
}

export default BankingWorkspace;
