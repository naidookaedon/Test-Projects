"""Use the operating system's certificate store for outbound HTTPS.

Keeps TLS verification on behind corporate proxies or antivirus HTTPS scanning,
where Python's bundled certificates would not include the local root.
"""

import truststore

truststore.inject_into_ssl()
