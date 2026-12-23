"""HTTP helpers for ingestion."""

import truststore

# Use the operating system's certificate store, so TLS works behind
# corporate proxies or antivirus HTTPS scanning without disabling verification.
truststore.inject_into_ssl()

USER_AGENT = "ethekwini-bylaws-assistant/0.1 (portfolio project; indexes public by-laws)"
