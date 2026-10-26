export default function ManutencaoPage() {
  return (
    <div
      style={{
        minHeight: "100vh",
        width: "100%",
        margin: 0,
        background: "#000",
        color: "#fff",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        textAlign: "center",
        padding: "32px",
        boxSizing: "border-box",
        fontFamily: "system-ui, -apple-system, sans-serif",
      }}
    >
      <p
        style={{
          margin: 0,
          fontSize: "clamp(1.25rem, 3vw, 2rem)",
          fontWeight: 500,
          letterSpacing: "0.02em",
          lineHeight: 1.4,
        }}
      >
        Manutenção para ajuste de banco de dados
      </p>
    </div>
  );
}
