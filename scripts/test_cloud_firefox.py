#!/usr/bin/env python3
"""Optional headless Firefox smoke test against a local mock model, no real key."""
import argparse
import base64
import json
import os
from pathlib import Path
import socket
import struct
import zlib
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

ROOT = Path(__file__).resolve().parents[1]


class Marionette:
    def __init__(self, port):
        self.sock = socket.create_connection(('127.0.0.1', port), timeout=3)
        self.sock.settimeout(25)
        self.counter = 0
        self.receive()

    def receive(self):
        length = b''
        while True:
            byte = self.sock.recv(1)
            if not byte:
                raise EOFError('Marionette disconnected')
            if byte == b':':
                break
            length += byte
        data = b''
        while len(data) < int(length):
            part = self.sock.recv(int(length) - len(data))
            if not part:
                raise EOFError('Incomplete packet')
            data += part
        return json.loads(data)

    def call(self, method, params):
        self.counter += 1
        body = json.dumps([0, self.counter, method, params]).encode()
        self.sock.sendall(str(len(body)).encode() + b':' + body)
        reply = self.receive()
        if reply[2]:
            raise RuntimeError(reply[2])
        return reply[3]

    def js(self, script):
        return self.call('WebDriver:ExecuteScript', {'script': script, 'args': [], 'newSandbox': True, 'sandbox': 'default'})['value']

    def wait(self, expression):
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if self.js('return Boolean(' + expression + ');'):
                return
            time.sleep(.1)
        raise AssertionError('Timed out: ' + expression + '\nPage: ' + self.js('return document.body.innerText;'))


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--firefox', default='/opt/apps/net.mozilla.firefox/firefox')
    args = parser.parse_args()
    requests = []

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
            requests.append(body)
            assert self.headers.get('Authorization') == 'Bearer mock-key'
            if body.get('model') == 'text-only':
                self.send_response(400)
                self.send_header('Content-Type', 'application/json')
                self.end_headers()
                self.wfile.write(json.dumps({'error': {'message': 'This model does not support image input'}}).encode())
                return
            messages = body['messages']
            if messages[-1]['role'] == 'user' and 'tool smoke' in str(messages[-1]['content']):
                chunk = {'tool_calls': [{'index': 0, 'id': 'smoke-call', 'type': 'function',
                                        'function': {'name': 'list_open_tabs', 'arguments': '{}'}}]}
                finish = 'tool_calls'
            else:
                chunk = {'content': 'MOCK_OK 你好'}
                finish = 'stop'
            self.send_response(200)
            self.send_header('Content-Type', 'text/event-stream')
            self.end_headers()
            for value in [{'choices': [{'delta': chunk, 'finish_reason': None}]},
                          {'choices': [{'delta': {}, 'finish_reason': finish}]}]:
                self.wfile.write(('data: ' + json.dumps(value, ensure_ascii=False) + '\n\n').encode())
            self.wfile.write(b'data: [DONE]\n\n')

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    endpoint = f'http://127.0.0.1:{server.server_port}/v1/chat/completions'
    output = ROOT / 'dist/cloud-smoke'
    output.mkdir(parents=True, exist_ok=True)
    client = None
    with tempfile.TemporaryDirectory(prefix='cloud-firefox-') as directory, (output / 'firefox.log').open('w') as log:
        profile = Path(directory)
        with socket.socket() as reservation:
            reservation.bind(('127.0.0.1', 0))
            port = reservation.getsockname()[1]
        (profile / 'user.js').write_text(f'user_pref("marionette.port", {port});\n'
                                       'user_pref("browser.shell.checkDefaultBrowser", false);\n'
                                       'user_pref("browser.startup.page", 0);\n'
                                       'user_pref("intl.locale.requested", "zh-CN");\n')
        process = subprocess.Popen([args.firefox, '--headless', '--no-remote', '--profile', str(profile),
                                    '--marionette', '--remote-allow-system-access', 'about:blank'],
                                   stdout=log, stderr=subprocess.STDOUT,
                                   env={**os.environ, 'MOZ_REMOTE_ALLOW_SYSTEM_ACCESS': '1'})
        try:
            deadline = time.monotonic() + 40
            while time.monotonic() < deadline:
                if process.poll() is not None:
                    raise RuntimeError('Firefox exited; see dist/cloud-smoke/firefox.log')
                try:
                    client = Marionette(port)
                    break
                except OSError:
                    time.sleep(.25)
            if client is None:
                raise RuntimeError('Firefox startup timed out')
            client.call('WebDriver:NewSession', {'capabilities': {}})
            client.call('Marionette:SetContext', {'value': 'chrome'})
            script = '''const done = arguments[arguments.length - 1];
(async () => {
 const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
 const file = Cc["@mozilla.org/file/local;1"].createInstance(Ci.nsIFile);
 file.initWithPath(PATH);
 await AddonManager.installTemporaryAddon(file);
 return WebExtensionPolicy.getByID("openkylin-browser-ai-cloud@openkylin.top").getURL("popup.html");
})().then(done, error => done({ error: String(error) }));'''.replace('PATH', json.dumps(str(ROOT / 'firefox')))
            url = client.call('WebDriver:ExecuteAsyncScript', {'script': script, 'args': [], 'newSandbox': True,
                                                             'sandbox': 'default', 'scriptTimeout': 20000})['value']
            assert isinstance(url, str), url
            client.call('Marionette:SetContext', {'value': 'content'})
            client.call('WebDriver:SetWindowRect', {'width': 620, 'height': 950})
            client.call('WebDriver:Navigate', {'url': url})
            client.wait('document.getElementById("modelSettingsButton")')
            client.js('document.getElementById("modelSettingsButton").click();')
            client.wait('document.getElementById("modelSettingsDialog").open')
            client.js('document.getElementById("addModelButton").click();')
            assert client.js('return document.getElementById("modelTools").checked && document.getElementById("modelVision").checked;')
            for field, value in {'modelDisplayName': '测试模型', 'modelEndpoint': endpoint,
                                 'modelApiKey': 'mock-key', 'modelApiName': 'mock-model'}.items():
                client.js(f'const el=document.getElementById({json.dumps(field)}); el.value={json.dumps(value)}; el.dispatchEvent(new Event("input", {{bubbles:true}}));')
            client.js('document.getElementById("testModelConnection").click();')
            client.wait('document.getElementById("modelEditorStatus").textContent.includes("连接成功") || document.getElementById("modelEditorStatus").textContent.includes("Connected;")')
            shot = client.call('WebDriver:TakeScreenshot', {'id': None, 'full': False, 'scroll': False})['value']
            (output / 'model-settings.png').write_bytes(base64.b64decode(shot))
            client.js('document.getElementById("saveModelButton").click();')
            client.wait('!document.getElementById("modelEditorDialog").open && document.querySelectorAll("#configuredModels li").length === 1')
            client.js('document.getElementById("closeModelSettings").click();')
            client.wait('!document.getElementById("modelSelect").disabled')
            client.call('WebDriver:Navigate', {'url': 'about:blank'})
            client.call('Marionette:SetContext', {'value': 'chrome'})
            reload_script = '''const done = arguments[arguments.length - 1];
(async () => {
 const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
 const id = "openkylin-browser-ai-cloud@openkylin.top";
 const addon = await AddonManager.getAddonByID(id);
 await addon.reload();
 return WebExtensionPolicy.getByID(id).getURL("popup.html");
})().then(done, error => done({ error: String(error) }));'''
            url = client.call('WebDriver:ExecuteAsyncScript', {'script': reload_script, 'args': [], 'newSandbox': True,
                                                             'sandbox': 'default', 'scriptTimeout': 20000})['value']
            assert isinstance(url, str), url
            client.call('Marionette:SetContext', {'value': 'content'})
            client.call('WebDriver:Navigate', {'url': url})
            client.wait('document.getElementById("modelSelect")?.selectedOptions[0]?.textContent.includes("测试模型") && document.getElementById("modelListNotice").hidden')
            for text in ['Hello smoke', 'Follow up smoke', 'tool smoke']:
                client.js(f'document.getElementById("messageInput").value={json.dumps(text)}; document.getElementById("chatForm").requestSubmit();')
                client.wait('!document.getElementById("sendButton").disabled && document.getElementById("messages").textContent.includes("MOCK_OK")')
            assert len(requests) == 5, len(requests)
            assert len(requests[2]['messages']) == 4, requests[2]
            assert requests[-1]['messages'][-1]['role'] == 'tool', requests[-1]
            assert requests[-1]['messages'][-1]['tool_call_id'] == 'smoke-call'
            assert isinstance(json.loads(requests[-1]['messages'][-1]['content']).get('tabs'), list)
            client.js('document.getElementById("modelSettingsButton").click();')
            client.wait('document.querySelectorAll("#configuredModels li").length === 1')
            client.js('document.querySelector("#configuredModels button").click();')
            client.wait('document.getElementById("modelEditorDialog").open')
            assert client.js('return document.getElementById("modelApiKey").type;') == 'password'
            client.js('document.getElementById("modelApiKey").value=""; document.getElementById("cancelModelEdit").click();')
            # Cancelling editing must not change the saved key.
            client.js('document.querySelector("#configuredModels button").click();')
            assert client.js('return document.getElementById("modelApiKey").value;') == 'mock-key'
            client.call('WebDriver:SetWindowRect', {'width': 400, 'height': 800})
            assert client.js('const el=document.getElementById("modelEditorDialog"); return el.scrollWidth <= el.clientWidth;')
            shot = client.call('WebDriver:TakeScreenshot', {'id': None, 'full': False, 'scroll': False})['value']
            (output / 'model-settings-narrow.png').write_bytes(base64.b64decode(shot))
            client.js('document.getElementById("modelVision").checked=true; document.getElementById("saveModelButton").click();')
            client.wait('!document.getElementById("modelEditorDialog").open')
            client.js('document.getElementById("closeModelSettings").click();')
            # A valid PNG built locally: no remote image or real model is used.
            def chunk(kind, payload):
                return struct.pack('!I', len(payload)) + kind + payload + struct.pack('!I', zlib.crc32(kind + payload))
            png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('!2I5B', 64, 64, 8, 2, 0, 0, 0))
            png += chunk(b'IDAT', zlib.compress((b'\0' + b'\x40\x80\xc0' * 64) * 64)) + chunk(b'IEND', b'')
            encoded = base64.b64encode(png).decode()
            image_transfer = '''
const bytes = Uint8Array.from(atob(ENCODED), c => c.charCodeAt(0));
const dt = new DataTransfer();
dt.items.add(new File([bytes], "smoke.png", {type: "image/png"}));
'''.replace('ENCODED', json.dumps(encoded))
            upload = image_transfer + '''
const input = document.getElementById("imageUploadInput");
input.files = dt.files;
input.dispatchEvent(new Event("change", {bubbles: true}));'''
            count = len(requests)
            client.js(upload)
            client.wait('document.getElementById("imageAttachment").classList.contains("ready") && document.getElementById("imageAttachmentPreview").naturalWidth > 0')
            assert len(requests) == count, 'Image selection must not issue a network request'
            shot = client.call('WebDriver:TakeScreenshot', {'id': None, 'full': False, 'scroll': False})['value']
            (output / 'image-attachment.png').write_bytes(base64.b64decode(shot))
            client.js('document.getElementById("openImagePreviewButton").click();')
            client.wait('document.getElementById("imagePreviewDialog").open && document.getElementById("fullImagePreview").naturalWidth > 0')
            client.js('document.querySelector("#imagePreviewDialog button").click();')
            client.wait('!document.getElementById("imagePreviewDialog").open && !document.getElementById("fullImagePreview").hasAttribute("src")')
            client.js('document.getElementById("removeImageAttachmentButton").click();')
            assert client.js('return document.getElementById("imageAttachment").hidden && document.activeElement.id === "messageInput";')
            paste = image_transfer + '''
const input = document.getElementById("messageInput");
const event = new ClipboardEvent("paste", {bubbles: true, cancelable: true});
Object.defineProperty(event.wrappedJSObject || event, "clipboardData", {value: dt});
return !input.dispatchEvent(event);'''
            assert client.js(paste)
            client.wait('document.getElementById("imageAttachment").classList.contains("ready") && !document.getElementById("openImagePreviewButton").hidden')
            assert len(requests) == count, 'Pasting or previewing an image must not issue a network request'
            client.js('document.getElementById("messageInput").value="Describe this picture"; document.getElementById("chatForm").requestSubmit();')
            client.wait('!document.getElementById("sendButton").disabled && document.getElementById("imageAttachment").hidden')
            assert len(requests) == count + 1
            content = requests[-1]['messages'][-1]['content']
            assert content[0] == {'type': 'text', 'text': 'Describe this picture'}
            assert content[1]['image_url']['url'] == 'data:image/png;base64,' + encoded
            assert requests[-1]['model'] == 'mock-model'
            client.js('document.getElementById("messageInput").value="What about its color?"; document.getElementById("chatForm").requestSubmit();')
            client.wait('!document.getElementById("sendButton").disabled')
            assert requests[-1]['messages'][-3]['content'] == content
            # Switch the configured model to a mock text-only endpoint response.
            client.js('document.getElementById("modelSettingsButton").click();')
            client.wait('document.querySelectorAll("#configuredModels li").length === 1')
            client.js('document.querySelector("#configuredModels button").click();')
            client.js('document.getElementById("modelApiName").value="text-only"; document.getElementById("saveModelButton").click();')
            client.wait('!document.getElementById("modelEditorDialog").open')
            client.js('document.getElementById("closeModelSettings").click();')
            client.js(upload)
            client.wait('document.getElementById("imageAttachment").classList.contains("ready")')
            client.js('document.getElementById("messageInput").value=""; document.getElementById("chatForm").requestSubmit();')
            client.wait('!document.getElementById("sendButton").disabled && (document.getElementById("messages").textContent.includes("当前模型不支持图片输入") || document.getElementById("messages").textContent.includes("The current model does not support image input"))')
            assert requests[-1]['model'] == 'text-only'
            client.js('document.getElementById("modelSettingsButton").click();')
            client.wait('document.querySelectorAll("#configuredModels li").length === 1')
            client.js('document.querySelectorAll("#configuredModels button")[1].click();')
            client.wait('document.getElementById("messageDialog").open')
            client.js('document.getElementById("messageDialogConfirm").click();')
            client.wait('document.querySelectorAll("#configuredModels li").length === 0 && document.getElementById("modelSelect").disabled')
            print('PASS: actual Firefox temporary extension; model CRUD/test, masked key, cancel edit, narrow layout, multi-turn chat, tool round trip, image upload/paste/preview/removal, direct image+text, image follow-up and unsupported-image errors against a local mock.', flush=True)
        finally:
            server.shutdown()
            if client:
                try:
                    client.call('Marionette:Quit', {'flags': ['eForceQuit']})
                except Exception:
                    pass
                client.sock.close()
            try:
                process.wait(timeout=10)
            except subprocess.TimeoutExpired:
                process.terminate()
                process.wait(timeout=5)


if __name__ == '__main__':
    main()
