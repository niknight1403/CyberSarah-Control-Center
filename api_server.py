from __future__ import annotations

import hmac
import json
import os
from pathlib import Path

from flask import Flask, jsonify, request

app = Flask(__name__)
BASE_DIR = Path(os.getenv("CYBERSARAH_BASE_DIR", Path(__file__).resolve().parent))


@app.get("/api/status")
def get_status():
    return jsonify({"system": "CyberSarah Control Center", "status": "ok"})


@app.get("/api/products/staging")
def get_staging_products():
    staging_path = BASE_DIR / "modules" / "ai_health_influencer" / "config" / "staging_products.json"
    if not staging_path.exists():
        return jsonify({"status": "success", "products": []})
    try:
        with staging_path.open("r", encoding="utf-8") as staging_file:
            products = json.load(staging_file)
    except (OSError, json.JSONDecodeError):
        return jsonify({"status": "error", "message": "Produktkatalog konnte nicht gelesen werden."}), 500
    return jsonify({"status": "success", "products": products})


@app.post("/api/auth/login")
def login():
    data = request.get_json(silent=True) or {}
    email = str(data.get("email", ""))
    password = str(data.get("password", ""))
    expected_email = os.getenv("CYBERSARAH_ADMIN_EMAIL", "")
    expected_password = os.getenv("CYBERSARAH_ADMIN_PASSWORD", "")
    access_token = os.getenv("CYBERSARAH_ADMIN_ACCESS_TOKEN", "")

    if not expected_email or not expected_password or not access_token:
        return jsonify({"status": "error", "message": "Admin-Login ist nicht konfiguriert."}), 503
    if not hmac.compare_digest(email, expected_email) or not hmac.compare_digest(password, expected_password):
        return jsonify({"status": "error", "message": "Ungültige Anmeldedaten."}), 401

    return jsonify({
        "status": "success",
        "role": "admin",
        "access_token": access_token,
        "message": "Anmeldung erfolgreich.",
    })


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.getenv("PORT", "5000")), debug=False)
