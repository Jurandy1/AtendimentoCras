import React, { useState } from "react";
import {
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  GoogleAuthProvider,
  signOut,
} from "firebase/auth";
import {
  collection,
  query,
  where,
  getDocs,
  doc,
  setDoc,
  deleteDoc,
  deleteField,
} from "firebase/firestore";
import { Tv } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import SaoLuisLogo from "../assets/SaoLuis.png";
import RuaDoGiz from "../assets/rua-do-giz.jpg";
import { normalizeRole } from "../utils/helpers";

const isGestaoRole = (raw) => {
  const role = normalizeRole(raw || "");
  return ["coordenador", "coordenadora", "admin", "superintendente", "master", "super_admin"].includes(
    role
  );
};

const pickAtendenteDoc = (docs) => {
  if (!docs?.length) return null;
  const gestao = docs.find((d) =>
    isGestaoRole(d.data()?.roleNorm || d.data()?.role || d.data()?.cargo)
  );
  return gestao || docs[0];
};

/** Se o UID Auth ficou com ficha de outra pessoa e existe doc fantasma de gestão no mesmo e-mail, restaura. */
const repairOverwrittenGestaoProfile = async ({ db, appId, uid, emailNorm, docs }) => {
  if (!uid || !emailNorm || !docs?.length) return null;
  const gestaoDoc = docs.find((d) =>
    isGestaoRole(d.data()?.roleNorm || d.data()?.role || d.data()?.cargo)
  );
  const uidDoc = docs.find((d) => d.id === uid) || null;
  if (!gestaoDoc || !uidDoc || gestaoDoc.id === uidDoc.id) return null;
  if (isGestaoRole(uidDoc.data()?.roleNorm || uidDoc.data()?.role || uidDoc.data()?.cargo)) {
    return gestaoDoc;
  }

  const source = gestaoDoc.data() || {};
  const roleNorm = normalizeRole(source.roleNorm || source.role || source.cargo || "coordenador");
  const restored = {
    nome: source.nome || emailNorm,
    email: emailNorm,
    uid,
    role: source.role || "coordenadora",
    roleNorm,
    cargo: source.cargo || "Coordenador(a)",
    cras_id: source.cras_id || "",
    tipos_atende: Array.isArray(source.tipos_atende) ? source.tipos_atende : [],
    salas_permitidas: Array.isArray(source.salas_permitidas) ? source.salas_permitidas : [],
    permissions: Array.isArray(source.permissions) ? source.permissions : [],
    matricula: source.matricula || null,
    guiche: source.guiche || "",
    status: source.status || "offline",
    emAtendimento: false,
    atendimentoAtualId: null,
    pausaInicio: null,
    pausaMotivo: null,
    senha: deleteField(),
    aliasIds: deleteField(),
    updatedAt: new Date(),
  };

  await setDoc(doc(db, `artifacts/${appId}/public/data/atendentes`, uid), restored, {
    merge: true,
  });
  try {
    await deleteDoc(gestaoDoc.ref);
  } catch (err) {
    console.warn("Login: não removeu doc fantasma de gestão:", err?.message || err);
  }
  return { id: uid, data: () => restored };
};

function LoginPage() {
  const { auth, db, appId } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState("");
  const [senha, setSenha] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const syncAtendenteLoginProfile = async (uid, emailNorm, snapAtDocs) => {
    let chosen = pickAtendenteDoc(snapAtDocs);
    try {
      const repaired = await repairOverwrittenGestaoProfile({
        db,
        appId,
        uid,
        emailNorm,
        docs: snapAtDocs,
      });
      if (repaired) chosen = repaired;
    } catch (repairErr) {
      console.warn("Login: falha ao reparar perfil de gestão:", repairErr?.message || repairErr);
    }

    const atData = (typeof chosen?.data === "function" ? chosen.data() : chosen?.data) || {};
    const roleNorm = normalizeRole(
      atData.roleNorm || atData.role || atData.cargo || "atendente"
    );
    const perfil = {
      email: emailNorm,
      nome: atData.nome || emailNorm,
      role: roleNorm,
      roleNorm,
      cargo: atData.cargo || "",
      cras_id: atData.cras_id || "",
      permissions: Array.isArray(atData.permissions) ? atData.permissions : [],
    };
    try {
      await setDoc(doc(db, `artifacts/${appId}/public/data/users`, uid), perfil, { merge: true });
    } catch (err) {
      console.error("Erro ao criar perfil de usuário (atendente):", err);
    }
    try {
      await setDoc(doc(db, `artifacts/${appId}/public/data/users_by_email`, emailNorm), perfil, {
        merge: true,
      });
    } catch (err) {
      console.error("Erro ao salvar users_by_email:", err);
    }
  };

  const handleGoogleLogin = async () => {
    if (!auth || !db) return;
    setLoading(true);
    setError(null);
    try {
      const provider = new GoogleAuthProvider();
      const result = await signInWithPopup(auth, provider);
      const user = result.user;
      const emailNorm = (user.email || "").trim().toLowerCase();
      let autorizado = false;

      if (emailNorm) {
        const atendentesRef = collection(db, `artifacts/${appId}/public/data/atendentes`);
        const qAt = query(atendentesRef, where("email", "==", emailNorm));
        const snapAt = await getDocs(qAt);
        if (!snapAt.empty) {
          const atData = snapAt.docs[0].data() || {};
          const perfil = {
            email: emailNorm,
            nome: atData.nome || user.displayName || "",
            role: "atendente",
            cras_id: atData.cras_id || "",
          };
          try {
            await setDoc(
              doc(db, `artifacts/${appId}/public/data/users_by_email`, emailNorm),
              perfil,
              { merge: true }
            );
          } catch {}
          try {
            await setDoc(doc(db, `artifacts/${appId}/public/data/users`, user.uid), perfil, {
              merge: true,
            });
          } catch {}
          autorizado = true;
        }
      }

      if (!autorizado) {
        let snapWl = null;
        try {
          const whitelistRef = collection(db, `artifacts/${appId}/public/data/users_whitelist`);
          const qWl = query(whitelistRef, where("email", "==", emailNorm));
          snapWl = await getDocs(qWl);
        } catch (err) {
          console.error("Erro ao consultar users_whitelist (Google):", err);
        }

        if (!snapWl || snapWl.empty) {
          await signOut(auth);
          throw new Error("Seu e-mail não está autorizado para acesso técnico.");
        }

        const wl = snapWl.docs[0].data() || {};
        if (!["atendente", "coordenadora", "superintendente"].includes(wl.role)) {
          await signOut(auth);
          throw new Error("Seu perfil não possui cargo técnico autorizado.");
        }

        const perfil = {
          email: emailNorm,
          nome: user.displayName || wl.nome || "",
          role: wl.role,
          cras_id: wl.cras_id || "",
        };
        try {
          await setDoc(
            doc(db, `artifacts/${appId}/public/data/users_by_email`, emailNorm),
            perfil,
            { merge: true }
          );
        } catch {}
        try {
          await setDoc(doc(db, `artifacts/${appId}/public/data/users`, user.uid), perfil, {
            merge: true,
          });
        } catch {}
      }

      navigate("/");
    } catch (err) {
      console.error(err);
      setError(err.message || "Erro no login com Google");
      if (auth.currentUser) {
        try {
          await signOut(auth);
        } catch {}
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!auth || !db) return;
    setLoading(true);
    setError(null);
    try {
      const emailNorm = (email || "").trim().toLowerCase();

      try {
        await signInWithEmailAndPassword(auth, emailNorm, senha);

        const atendentesRef = collection(db, `artifacts/${appId}/public/data/atendentes`);
        const qAt = query(atendentesRef, where("email", "==", emailNorm));
        const snapAt = await getDocs(qAt);

        let snapWl = { empty: true };
        try {
          const whitelistRef = collection(db, `artifacts/${appId}/public/data/users_whitelist`);
          const qWl = query(whitelistRef, where("email", "==", emailNorm));
          snapWl = await getDocs(qWl);
        } catch (err) {
          console.error("Erro ao consultar users_whitelist (email/senha):", err);
        }

        if (snapAt.empty && snapWl.empty) {
          await signOut(auth);
          throw new Error("Acesso negado. Usuário não cadastrado pelo administrador.");
        }

        if (!snapWl.empty && auth.currentUser) {
          const wl = snapWl.docs[0].data() || {};
          const perfil = {
            email: emailNorm,
            nome: wl.nome || emailNorm,
            role: normalizeRole(wl.role || "atendente"),
            cras_id: wl.cras_id || "",
          };
          try {
            await setDoc(
              doc(db, `artifacts/${appId}/public/data/users_by_email`, emailNorm),
              perfil,
              { merge: true }
            );
          } catch (err) {
            console.error("Erro ao salvar perfil no users_by_email (whitelist):", err);
          }
          try {
            await setDoc(
              doc(db, `artifacts/${appId}/public/data/users`, auth.currentUser.uid),
              perfil,
              { merge: true }
            );
          } catch (err) {
            console.error("Erro ao salvar perfil no users (whitelist):", err);
          }
        } else if (!snapAt.empty && auth.currentUser) {
          await syncAtendenteLoginProfile(auth.currentUser.uid, emailNorm, snapAt.docs);
        }
        navigate("/");
      } catch (loginError) {
        const codesParaCriar = [
          "auth/user-not-found",
          "auth/invalid-credential",
          "auth/invalid-login-credentials",
        ];

        if (codesParaCriar.includes(loginError.code)) {
          const atendentesRef = collection(db, `artifacts/${appId}/public/data/atendentes`);
          const q = query(atendentesRef, where("email", "==", emailNorm));
          const snap = await getDocs(q);

          if (!snap.empty) {
            const atData = snap.docs[0].data();
            try {
              const cred = await createUserWithEmailAndPassword(auth, emailNorm, senha);
              const userRef = doc(db, `artifacts/${appId}/public/data/users`, cred.user.uid);
              const perfil = {
                email: emailNorm,
                nome: atData.nome,
                role:
                  atData.role ||
                  (atData.cargo && atData.cargo.toLowerCase().includes("coordenad")
                    ? "coordenador"
                    : "atendente"),
                cras_id: atData.cras_id || "",
              };
              await setDoc(userRef, perfil, { merge: true });
              navigate("/");
              return;
            } catch (createErr) {
              if (createErr.code === "auth/email-already-in-use") {
                throw new Error("Senha incorreta. Verifique e tente novamente.");
              }
              throw createErr;
            }
          } else {
            throw new Error(
              "Acesso negado. Seu email não está cadastrado no sistema. Solicite acesso ao administrador."
            );
          }
        }

        throw loginError;
      }
    } catch (e) {
      console.error(e);
      setError(e.message || "Erro de autenticação");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="flex items-center justify-center min-h-screen bg-cover bg-center"
      style={{ backgroundImage: `url(${RuaDoGiz})` }}
    >
      <div className="absolute inset-0 bg-black/60" />
      <div className="relative bg-white p-8 rounded-xl shadow-lg w-full max-w-md">
        <div className="text-center mb-6">
          <img src={SaoLuisLogo} alt="Logo" className="h-24 md:h-28 mx-auto mb-4" />
          <h1 className="text-2xl font-bold text-blue-900">Acesso ao Sistema</h1>
          <p className="text-gray-500">Acesso Restrito</p>
        </div>

        <h2 className="text-xl font-semibold text-gray-800 mb-6 border-l-4 border-blue-600 pl-3">
          Entrar no Sistema
        </h2>

        <div className="space-y-6">
          <button
            type="button"
            onClick={() => navigate("/painel")}
            className="w-full flex items-center justify-center bg-blue-50 border border-blue-200 text-blue-800 font-medium py-3 rounded-lg hover:bg-blue-100 transition-colors shadow-sm"
          >
            <Tv size={20} className="mr-2" />
            Abrir Painel da TV (para exibição em telas)
          </button>

          <button
            type="button"
            onClick={handleGoogleLogin}
            disabled={loading}
            className="w-full flex items-center justify-center bg-white border border-gray-300 text-gray-700 font-medium py-3 rounded-lg hover:bg-gray-50 transition-colors shadow-sm disabled:opacity-60"
          >
            <svg className="h-5 w-5 mr-3" viewBox="0 0 24 24" aria-hidden="true">
              <path
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                fill="#4285F4"
              />
              <path
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                fill="#34A853"
              />
              <path
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.84z"
                fill="#FBBC05"
              />
              <path
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                fill="#EA4335"
              />
            </svg>
            Entrar com Google (Técnicos)
          </button>

          <div className="relative flex py-2 items-center">
            <div className="flex-grow border-t border-gray-300" />
            <span className="flex-shrink-0 mx-4 text-gray-400 text-sm">ou use email e senha</span>
            <div className="flex-grow border-t border-gray-300" />
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="seu.email@exemplo.com"
                required
                className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Senha</label>
              <input
                type="password"
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
                placeholder="Sua senha segura"
                required
                className="w-full p-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
              />
            </div>
            {error && (
              <div className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-md p-2">
                {error}
              </div>
            )}
            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center bg-blue-600 text-white font-semibold py-3 rounded-lg hover:bg-blue-700 transition-colors shadow-md disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {loading ? "Entrando..." : "Entrar"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

export default LoginPage;
