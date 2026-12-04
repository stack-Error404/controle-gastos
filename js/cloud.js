/*
 * Livro Caixa · Sincronização opcional (Supabase)
 * ---------------------------------------------------------------------------
 * Estratégia local-first:
 *  - o app continua funcionando 100% offline com localStorage;
 *  - quando autenticado, envia um snapshot das chaves "lc:" para a nuvem;
 *  - usa versionamento otimista para detectar edições em dois aparelhos;
 *  - nunca descarta alterações silenciosamente: em conflito, o usuário escolhe.
 */
(function () {
  "use strict";

  const TABLE = "ledger_state";
  const CONFIG = window.CLOUD_CONFIG || {};

  const META = {
    url: "lc:cloud:url",
    key: "lc:cloud:anonKey",
    version: "lc:cloud:version",
    syncedAt: "lc:cloud:syncedAt",
    dirty: "lc:cloud:dirty",
    user: "lc:cloud:userId",
    skipPull: "lc:cloud:skipPull"
  };

  // Chaves que não devem viajar entre aparelhos.
  const DEVICE_KEYS = new Set([
    "lc:v3:textZoom",
    "lc:v3:lastBackup",
    "lc:v3:month",
    "lc:v4:monthNavigationV1"
  ]);

  const $ = id => document.getElementById(id);

  let client = null;
  let session = null;
  let activeUserId = null;
  let syncing = false;
  let pendingPush = false;
  let applyingRemote = false;
  let syncTimer = null;
  let pendingRemote = null;
  let pendingKind = "both";
  let initialized = false;
  let authBusy = false;
  let lastInitUserId = null;
  let changeSeq = 0;

  const els = {};

  function cacheEls() {
    [
      "cloudBadge", "cloudUnconfigured", "cloudConfigForm", "cloudConfigUrl",
      "cloudConfigKey", "cloudConfigMessage", "cloudAuthPanel", "cloudAuthForm",
      "cloudEmail", "cloudPassword", "cloudSignUpBtn", "cloudAuthMessage",
      "cloudAccountPanel", "cloudUserEmail", "cloudSyncNote", "cloudStatusDot",
      "cloudSyncBtn", "cloudSignOutBtn", "cloudForcePushBtn", "cloudForcePullBtn",
      "cloudConflictModal", "cloudConflictTitle", "cloudConflictText",
      "cloudKeepLocal", "cloudKeepRemote", "cloudCancelConflict"
    ].forEach(id => { els[id] = $(id); });
  }

  function resolvedConfig() {
    const url = String(CONFIG.url || localStorage.getItem(META.url) || "").trim().replace(/\/+$/, "");
    const key = String(CONFIG.anonKey || localStorage.getItem(META.key) || "").trim();
    return { url, key, configured: Boolean(url && key) };
  }

  function appUrl() {
    return location.protocol === "file:"
      ? location.href
      : location.origin + location.pathname.replace(/index\.html$/, "");
  }

  function formatSyncDate(iso) {
    if (!iso) return "";
    try {
      return new Date(iso).toLocaleString("pt-BR", {
        day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit"
      });
    } catch {
      return "";
    }
  }

  function isDirty() {
    return localStorage.getItem(META.dirty) === "1";
  }

  function setDirty(value) {
    localStorage.setItem(META.dirty, value ? "1" : "0");
  }

  function snapshot() {
    const out = {};
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith("lc:")) continue;
      if (key.startsWith("lc:cloud:")) continue;
      if (DEVICE_KEYS.has(key)) continue;
      out[key] = localStorage.getItem(key);
    }
    return out;
  }

  function localSyncKeys() {
    return Object.keys(snapshot());
  }

  function hasData(state) {
    if (!state || typeof state !== "object") return false;
    for (const [key, raw] of Object.entries(state)) {
      if (key.startsWith("lc:v3:entries:")) {
        try {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr) && arr.length) return true;
        } catch { /* ignora snapshot inválido */ }
      }
      if (key.startsWith("lc:v3:budget:")) {
        if (Number(raw) > 0) return true;
      }
      if (key === "lc:v3:cards" || key === "lc:v3:recurring" || key === "lc:v4:createdMonths") {
        try {
          const value = JSON.parse(raw);
          if (Array.isArray(value) ? value.length : value && Object.keys(value).length) return true;
        } catch { /* ignora */ }
      }
    }
    return false;
  }

  function setView(mode) {
    if (!els.cloudUnconfigured) return;
    els.cloudUnconfigured.hidden = mode !== "unconfigured";
    els.cloudAuthPanel.hidden = mode !== "signed-out";
    els.cloudAccountPanel.hidden = mode !== "signed-in";
    if (els.cloudBadge) {
      els.cloudBadge.textContent =
        mode === "signed-in" ? "conectada" :
        mode === "signed-out" ? "desconectada" : "opcional";
    }
  }

  function setStatus(kind, detail) {
    if (!els.cloudSyncNote) return;
    const dot = els.cloudStatusDot;
    if (dot) {
      dot.classList.remove("online", "offline", "busy");
      dot.classList.add(kind === "synced" ? "online" : kind === "syncing" || kind === "dirty" ? "busy" : "offline");
    }
    if (els.cloudBadge && session) {
      els.cloudBadge.textContent =
        kind === "synced" ? "sincronizada" :
        kind === "syncing" ? "sincronizando" :
        kind === "dirty" ? "pendente" : "offline";
    }
    if (detail) {
      els.cloudSyncNote.textContent = detail;
      return;
    }
    if (!navigator.onLine) {
      els.cloudSyncNote.textContent = "Offline — as alterações continuam salvas neste aparelho.";
      return;
    }
    if (kind === "syncing") {
      els.cloudSyncNote.textContent = "Sincronizando com a nuvem…";
      return;
    }
    if (kind === "dirty") {
      els.cloudSyncNote.textContent = "Alterações pendentes. O envio é automático ao conectar.";
      return;
    }
    const at = formatSyncDate(localStorage.getItem(META.syncedAt));
    els.cloudSyncNote.textContent = at
      ? `Sincronizado em ${at}.`
      : "Conectado. Aguardando a primeira sincronização.";
  }

  function showToastSafe(message) {
    if (typeof window.showToast === "function") window.showToast(message);
  }

  function mapAuthError(error) {
    const message = String(error && error.message ? error.message : error || "");
    const lower = message.toLowerCase();
    if (lower.includes("invalid login credentials")) return "E-mail ou senha inválidos.";
    if (lower.includes("email not confirmed")) return "Confirme seu e-mail antes de entrar.";
    if (lower.includes("user already registered")) return "Este e-mail já possui conta. Use Entrar.";
    if (lower.includes("password should be at least")) return "A senha precisa ter pelo menos 6 caracteres.";
    if (lower.includes("unable to validate email")) return "E-mail inválido.";
    if (lower.includes("rate limit")) return "Muitas tentativas. Aguarde alguns minutos.";
    if (lower.includes("fetch") || lower.includes("network")) return "Sem conexão com a nuvem. Tente novamente.";
    return message || "Não foi possível concluir a operação.";
  }

  function setAuthMessage(text, isError = false) {
    if (!els.cloudAuthMessage) return;
    els.cloudAuthMessage.hidden = !text;
    els.cloudAuthMessage.textContent = text || "";
    els.cloudAuthMessage.style.color = isError ? "var(--red)" : "var(--green)";
  }

  function setAuthBusy(busy) {
    authBusy = busy;
    if (els.cloudAuthForm) {
      [...els.cloudAuthForm.querySelectorAll("button")].forEach(btn => { btn.disabled = busy; });
    }
    if (els.cloudSignUpBtn) els.cloudSignUpBtn.disabled = busy;
  }

  function markDirty() {
    if (!session || !client) return;
    changeSeq += 1;
    setDirty(true);
    setStatus("dirty");
    scheduleSync(1800);
  }

  function scheduleSync(delay = 1800) {
    if (!session) return;
    clearTimeout(syncTimer);
    syncTimer = setTimeout(() => { autoSync(); }, delay);
  }

  async function fetchRemote() {
    if (!session || !client) return { ok: false, reason: "no-session" };
    try {
      const { data, error } = await client
        .from(TABLE)
        .select("state,version,updated_at")
        .eq("user_id", session.user.id)
        .maybeSingle();
      if (error) throw error;
      return { ok: true, row: data || null };
    } catch (error) {
      const offline = !navigator.onLine || String(error && error.message).toLowerCase().includes("fetch");
      setStatus(offline ? "offline" : "error", offline
        ? "Sem conexão com a nuvem. As alterações continuam locais."
        : "Não foi possível consultar a nuvem. Tente novamente.");
      return { ok: false, error };
    }
  }

  function storeSynced(row, clearDirty = true) {
    if (!row) return;
    localStorage.setItem(META.version, String(row.version || 0));
    localStorage.setItem(META.syncedAt, row.updated_at || new Date().toISOString());
    if (clearDirty) setDirty(false);
    setStatus(clearDirty ? "synced" : "dirty");
  }

  async function pushSnapshot(baseVersion, force = false) {
    if (!session || !client || syncing) {
      if (syncing) pendingPush = true;
      return false;
    }
    if (!navigator.onLine) {
      setDirty(true);
      setStatus("offline");
      return false;
    }

    syncing = true;
    setStatus("syncing");
    const state = snapshot();
    const seqAtStart = changeSeq;
    const base = Number(baseVersion || 0);

    try {
      let row = null;

      if (base <= 0) {
        const { data, error } = await client
          .from(TABLE)
          .insert({ user_id: session.user.id, state, version: 1 })
          .select("version,updated_at")
          .single();
        if (error) {
          if (String(error.code) === "23505") {
            const remote = await fetchRemote();
            if (remote.ok && remote.row) showConflict("both", remote.row);
            return false;
          }
          throw error;
        }
        row = data;
      } else {
        const { data, error } = await client
          .from(TABLE)
          .update({ state, version: base + 1, updated_at: new Date().toISOString() })
          .eq("user_id", session.user.id)
          .eq("version", base)
          .select("version,updated_at")
          .maybeSingle();
        if (error) throw error;
        if (!data) {
          const remote = await fetchRemote();
          if (remote.ok && remote.row) showConflict("both", remote.row);
          else setStatus("error", "A nuvem mudou durante o envio. Tente sincronizar novamente.");
          return false;
        }
        row = data;
      }

      const unchanged = seqAtStart === changeSeq;
      storeSynced(row, unchanged);
      if (!unchanged) scheduleSync(500);
      if (force && unchanged) showToastSafe("Este aparelho foi enviado para a nuvem.");
      return true;
    } catch (error) {
      const offline = !navigator.onLine || String(error && error.message).toLowerCase().includes("fetch");
      setDirty(true);
      setStatus(offline ? "offline" : "error", offline
        ? "Sem conexão. As alterações serão enviadas quando voltar a internet."
        : "Falha ao enviar para a nuvem. Tente novamente.");
      return false;
    } finally {
      syncing = false;
      if (pendingPush) {
        pendingPush = false;
        scheduleSync(400);
      }
    }
  }

  function applyRemote(row) {
    if (!row || !row.state || typeof row.state !== "object") {
      showToastSafe("A nuvem ainda não tem dados para baixar.");
      return false;
    }

    applyingRemote = true;
    try {
      const remoteKeys = new Set(Object.keys(row.state));
      localSyncKeys().forEach(key => {
        if (!remoteKeys.has(key)) localStorage.removeItem(key);
      });
      Object.entries(row.state).forEach(([key, value]) => {
        if (typeof value === "string") localStorage.setItem(key, value);
      });
      localStorage.setItem(META.version, String(row.version || 0));
      localStorage.setItem(META.syncedAt, row.updated_at || new Date().toISOString());
      setDirty(false);
    } finally {
      applyingRemote = false;
    }

    sessionStorage.setItem(META.skipPull, "1");
    location.reload();
    return true;
  }

  function canAutoApply() {
    if (document.body.classList.contains("modal-open")) return false;
    const active = document.activeElement;
    if (active && ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName)) return false;
    return true;
  }

  async function autoSync() {
    if (!session || !client || syncing) return;
    if (!navigator.onLine) {
      setStatus("offline");
      return;
    }
    if (isDirty()) {
      await pushSnapshot(Number(localStorage.getItem(META.version) || 0));
      return;
    }
    await pullIfNewer(false);
  }

  async function syncNow(manual = false) {
    if (!session || !client || syncing) return;
    if (!navigator.onLine) {
      setStatus("offline");
      if (manual) showToastSafe("Sem conexão. Os dados continuam salvos neste aparelho.");
      return;
    }

    if (isDirty()) {
      await pushSnapshot(Number(localStorage.getItem(META.version) || 0), manual);
      return;
    }

    const remote = await fetchRemote();
    if (!remote.ok) return;
    if (!remote.row) {
      const local = snapshot();
      if (hasData(local)) await pushSnapshot(0, manual);
      else {
        setStatus("synced");
        if (manual) showToastSafe("Nuvem conectada. Ainda não há dados para enviar.");
      }
      return;
    }

    const lastVersion = Number(localStorage.getItem(META.version) || 0);
    if (remote.row.version > lastVersion) {
      if (manual || canAutoApply()) applyRemote(remote.row);
      else setStatus("dirty", "A nuvem tem alterações. Abra Sincronizar agora para aplicá-las.");
      return;
    }
    if (remote.row.version === lastVersion) {
      storeSynced(remote.row);
      if (manual) showToastSafe("Tudo sincronizado.");
      return;
    }
    showConflict("ahead", remote.row);
  }

  async function pullIfNewer(manual = false) {
    if (!session || !client || syncing) return;
    if (!navigator.onLine) {
      setStatus("offline");
      return;
    }
    const remote = await fetchRemote();
    if (!remote.ok) return;
    if (!remote.row) {
      if (manual) showToastSafe("A nuvem ainda está vazia.");
      return;
    }

    const lastVersion = Number(localStorage.getItem(META.version) || 0);
    if (remote.row.version > lastVersion) {
      if (isDirty()) {
        if (manual) showConflict("both", remote.row);
        else setStatus("dirty", "A nuvem tem alterações. Sincronize para escolher a versão.");
        return;
      }
      if (manual || canAutoApply()) applyRemote(remote.row);
      else setStatus("dirty", "A nuvem tem alterações. Abra Sincronizar agora para aplicá-las.");
      return;
    }
    if (remote.row.version < lastVersion) {
      if (manual) showConflict("ahead", remote.row);
      return;
    }
    if (manual) {
      storeSynced(remote.row);
      showToastSafe("Tudo sincronizado.");
    }
  }

  function showConflict(kind, remote) {
    if (!els.cloudConflictModal) return;
    pendingKind = kind;
    pendingRemote = remote || null;

    const first = kind === "first";
    const ahead = kind === "ahead";
    if (els.cloudConflictTitle) {
      els.cloudConflictTitle.textContent = first
        ? "Primeira sincronização"
        : ahead ? "A nuvem está atrás" : "Alterações em dois aparelhos";
    }
    if (els.cloudConflictText) {
      els.cloudConflictText.textContent = first
        ? "Este aparelho e a nuvem já possuem dados. Escolha qual versão deve prevalecer nesta primeira conexão."
        : ahead
          ? "A versão da nuvem está atrás deste aparelho. Escolha qual versão manter."
          : "Os dois lados mudaram desde a última sincronização. Escolha qual versão manter; a outra será substituída.";
    }
    if (els.cloudKeepLocal) {
      els.cloudKeepLocal.textContent = first ? "Enviar este aparelho" : "Manter este aparelho";
    }
    if (els.cloudKeepRemote) {
      els.cloudKeepRemote.textContent = first ? "Baixar da nuvem" : "Usar a nuvem";
    }
    els.cloudConflictModal.hidden = false;
    document.body.classList.add("modal-open");
    setTimeout(() => els.cloudKeepLocal && els.cloudKeepLocal.focus(), 50);
  }

  function closeConflict() {
    if (!els.cloudConflictModal) return;
    els.cloudConflictModal.hidden = true;
    document.body.classList.remove("modal-open");
    pendingRemote = null;
  }

  async function forcePush() {
    const remote = await fetchRemote();
    if (!remote.ok) return;
    const base = remote.row ? remote.row.version : 0;
    await pushSnapshot(base, true);
  }

  async function forcePull() {
    const remote = await fetchRemote();
    if (!remote.ok) return;
    if (!remote.row) {
      showToastSafe("A nuvem ainda não tem dados para baixar.");
      return;
    }
    if (!confirm("Substituir os dados deste aparelho pelos dados da nuvem?")) return;
    applyRemote(remote.row);
  }

  async function onSignedIn() {
    if (!session || !session.user) return;
    const userId = session.user.id;

    if (localStorage.getItem(META.user) !== userId) {
      localStorage.setItem(META.user, userId);
      localStorage.removeItem(META.version);
      localStorage.removeItem(META.syncedAt);
      setDirty(false);
    }

    activeUserId = userId;
    setView("signed-in");
    if (els.cloudUserEmail) els.cloudUserEmail.textContent = session.user.email || "Conta conectada";

    if (lastInitUserId === userId) return;
    lastInitUserId = userId;

    if (sessionStorage.getItem(META.skipPull) === "1") {
      sessionStorage.removeItem(META.skipPull);
      setStatus("synced");
      return;
    }

    await initialSync();
  }

  async function initialSync() {
    if (!session || !client || syncing) return;
    if (!navigator.onLine) {
      setStatus("offline");
      return;
    }

    setStatus("syncing");
    const remote = await fetchRemote();
    if (!remote.ok) return;

    const localState = snapshot();
    const localHas = hasData(localState);
    const remoteHas = remote.row ? hasData(remote.row.state) : false;
    const lastVersion = Number(localStorage.getItem(META.version) || 0);

    if (!remote.row) {
      if (localHas) await pushSnapshot(0);
      else setStatus("synced");
      return;
    }

    if (!remoteHas) {
      if (localHas) await pushSnapshot(remote.row.version);
      else storeSynced(remote.row);
      return;
    }

    if (!localHas) {
      applyRemote(remote.row);
      return;
    }

    if (!lastVersion) {
      showConflict("first", remote.row);
      return;
    }

    if (remote.row.version > lastVersion) {
      if (isDirty()) showConflict("both", remote.row);
      else applyRemote(remote.row);
      return;
    }

    if (remote.row.version === lastVersion) {
      if (isDirty()) await pushSnapshot(lastVersion);
      else storeSynced(remote.row);
      return;
    }

    showConflict("ahead", remote.row);
  }

  async function signIn(event) {
    event.preventDefault();
    if (!client || authBusy) return;
    const email = String(els.cloudEmail && els.cloudEmail.value || "").trim();
    const password = String(els.cloudPassword && els.cloudPassword.value || "");
    if (!email || !password) {
      setAuthMessage("Informe e-mail e senha.", true);
      return;
    }
    setAuthBusy(true);
    setAuthMessage("");
    try {
      const { data, error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw error;
      session = data.session;
      if (els.cloudPassword) els.cloudPassword.value = "";
      setAuthMessage("");
      await onSignedIn();
    } catch (error) {
      setAuthMessage(mapAuthError(error), true);
    } finally {
      setAuthBusy(false);
    }
  }

  async function signUp() {
    if (!client || authBusy) return;
    const email = String(els.cloudEmail && els.cloudEmail.value || "").trim();
    const password = String(els.cloudPassword && els.cloudPassword.value || "");
    if (!email || password.length < 6) {
      setAuthMessage("Informe um e-mail válido e uma senha com pelo menos 6 caracteres.", true);
      return;
    }
    setAuthBusy(true);
    setAuthMessage("");
    try {
      const { data, error } = await client.auth.signUp({
        email,
        password,
        options: { emailRedirectTo: appUrl() }
      });
      if (error) throw error;
      if (!data.session) {
        setAuthMessage("Conta criada. Confira seu e-mail para confirmar o cadastro e depois entre.", false);
        return;
      }
      session = data.session;
      if (els.cloudPassword) els.cloudPassword.value = "";
      await onSignedIn();
    } catch (error) {
      setAuthMessage(mapAuthError(error), true);
    } finally {
      setAuthBusy(false);
    }
  }

  async function signOut() {
    if (!client) return;
    if (!confirm("Sair da nuvem? Os dados continuam salvos neste aparelho.")) return;
    try {
      await client.auth.signOut();
    } catch { /* segue para o estado local */ }
    session = null;
    activeUserId = null;
    lastInitUserId = null;
    setView("signed-out");
    setAuthMessage("");
    showToastSafe("Você saiu da nuvem. Os dados locais foram mantidos.");
  }

  function saveConfig(event) {
    event.preventDefault();
    const url = String(els.cloudConfigUrl && els.cloudConfigUrl.value || "").trim().replace(/\/+$/, "");
    const key = String(els.cloudConfigKey && els.cloudConfigKey.value || "").trim();
    if (!/^https?:\/\//i.test(url) || key.length < 20) {
      if (els.cloudConfigMessage) {
        els.cloudConfigMessage.hidden = false;
        els.cloudConfigMessage.textContent = "Informe a URL do projeto e a chave anon public.";
        els.cloudConfigMessage.style.color = "var(--red)";
      }
      return;
    }
    localStorage.setItem(META.url, url);
    localStorage.setItem(META.key, key);
    location.reload();
  }

  function wireEvents() {
    if (els.cloudConfigForm) els.cloudConfigForm.addEventListener("submit", saveConfig);
    if (els.cloudAuthForm) els.cloudAuthForm.addEventListener("submit", signIn);
    if (els.cloudSignUpBtn) els.cloudSignUpBtn.addEventListener("click", signUp);
    if (els.cloudSignOutBtn) els.cloudSignOutBtn.addEventListener("click", signOut);
    if (els.cloudSyncBtn) els.cloudSyncBtn.addEventListener("click", () => syncNow(true));
    if (els.cloudForcePushBtn) els.cloudForcePushBtn.addEventListener("click", forcePush);
    if (els.cloudForcePullBtn) els.cloudForcePullBtn.addEventListener("click", forcePull);

    if (els.cloudKeepLocal) els.cloudKeepLocal.addEventListener("click", () => {
      closeConflict();
      forcePush();
    });
    if (els.cloudKeepRemote) els.cloudKeepRemote.addEventListener("click", () => {
      const remote = pendingRemote;
      closeConflict();
      if (remote) applyRemote(remote);
      else showToastSafe("A nuvem não está disponível agora.");
    });
    if (els.cloudCancelConflict) els.cloudCancelConflict.addEventListener("click", () => {
      closeConflict();
      setStatus("dirty", "Conflito pendente. Use Sincronizar agora para escolher uma versão.");
    });
    if (els.cloudConflictModal) {
      els.cloudConflictModal.addEventListener("click", event => {
        if (event.target === els.cloudConflictModal) closeConflict();
      });
      document.addEventListener("keydown", event => {
        if (event.key === "Escape" && !els.cloudConflictModal.hidden) closeConflict();
      });
    }

    window.addEventListener("online", () => {
      setStatus("syncing", "Conexão restabelecida. Sincronizando…");
      scheduleSync(800);
    });
    window.addEventListener("offline", () => {
      if (session) setStatus("offline");
    });

    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && session) {
        pullIfNewer(false);
      } else if (document.visibilityState === "hidden" && session && isDirty()) {
        autoSync();
      }
    });

    setInterval(() => {
      if (document.visibilityState === "visible" && session) pullIfNewer(false);
    }, 60000);

    // Captura qualquer gravação local do app e agenda o envio automático.
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      originalSetItem.call(this, key, value);
      if (this !== window.localStorage || applyingRemote) return;
      if (typeof key !== "string" || !key.startsWith("lc:")) return;
      if (key.startsWith("lc:cloud:") || DEVICE_KEYS.has(key)) return;
      markDirty();
    };

    // Exclusões também precisam chegar à nuvem (ex.: orçamento zerado).
    const originalRemoveItem = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      const tracked = this === window.localStorage &&
        typeof key === "string" &&
        key.startsWith("lc:") &&
        !key.startsWith("lc:cloud:") &&
        !DEVICE_KEYS.has(key) &&
        this.getItem(key) !== null;
      originalRemoveItem.call(this, key);
      if (tracked && !applyingRemote) markDirty();
    };

    const originalClear = Storage.prototype.clear;
    Storage.prototype.clear = function () {
      const tracked = this === window.localStorage && localSyncKeys().length > 0;
      originalClear.call(this);
      if (tracked && !applyingRemote) markDirty();
    };
  }

  async function init() {
    cacheEls();
    wireEvents();

    const cfg = resolvedConfig();
    if (!cfg.configured) {
      setView("unconfigured");
      return;
    }

    if (!window.supabase || typeof window.supabase.createClient !== "function") {
      setView("unconfigured");
      if (els.cloudConfigMessage) {
        els.cloudConfigMessage.hidden = false;
        els.cloudConfigMessage.textContent = "Biblioteca da nuvem não carregou. Verifique a conexão e recarregue.";
        els.cloudConfigMessage.style.color = "var(--red)";
      }
      return;
    }

    try {
      client = window.supabase.createClient(cfg.url, cfg.key, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true
        }
      });
    } catch (error) {
      setView("unconfigured");
      if (els.cloudConfigMessage) {
        els.cloudConfigMessage.hidden = false;
        els.cloudConfigMessage.textContent = "Configuração da nuvem inválida. Confira URL e chave anon.";
        els.cloudConfigMessage.style.color = "var(--red)";
      }
      return;
    }

    try {
      const { data } = await client.auth.getSession();
      session = data && data.session ? data.session : null;
    } catch {
      session = null;
    }

    client.auth.onAuthStateChange((event, nextSession) => {
      setTimeout(() => {
        if (event === "SIGNED_OUT") {
          session = null;
          activeUserId = null;
          lastInitUserId = null;
          setView("signed-out");
          return;
        }
        if (nextSession && nextSession.user) {
          const changed = nextSession.user.id !== activeUserId;
          session = nextSession;
          if (changed) onSignedIn();
          else setView("signed-in");
        }
      }, 0);
    });

    initialized = true;
    if (session) await onSignedIn();
    else setView("signed-out");
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init, { once: true });
  } else {
    init();
  }

  // Expõe um pequeno utilitário para depuração manual no console.
  window.LivroCaixaCloud = {
    sync: () => syncNow(true),
    pull: () => pullIfNewer(true),
    status: () => ({
      configured: resolvedConfig().configured,
      signedIn: Boolean(session),
      email: session && session.user ? session.user.email : null,
      version: Number(localStorage.getItem(META.version) || 0),
      dirty: isDirty(),
      syncing,
      initialized
    })
  };
})();
