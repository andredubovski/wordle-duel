import http.server
import ssl
import socketserver

# --- HTTPS Server on port 443 ---
class SecureHandler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        return super().do_GET()

https_server = http.server.HTTPServer(('0.0.0.0', 443), SecureHandler)
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain(
    certfile='/etc/letsencrypt/live/somerd.in/fullchain.pem',
    keyfile='/etc/letsencrypt/live/somerd.in/privkey.pem'
)
https_server.socket = context.wrap_socket(https_server.socket, server_side=True)


# --- HTTP Redirect Server on port 80 ---
class RedirectHandler(http.server.BaseHTTPRequestHandler):
    def address_string(self):
        return self.client_address[0]  # skip reverse DNS

    def do_GET(self):
        new_url = f"https://somerd.in{self.path}" 
        self.send_response(301)
        self.send_header('Location', new_url)
        self.end_headers()

http_redirect = socketserver.TCPServer(('0.0.0.0', 80), RedirectHandler)


# --- Run both servers concurrently ---
import threading

threading.Thread(target=https_server.serve_forever, daemon=True).start()
print("HTTPS server running on port 443")

threading.Thread(target=http_redirect.serve_forever, daemon=True).start()
print("HTTP redirect server running on port 80")

# Keep the main thread alive
import time
while True:
    time.sleep(60)

