"""Check the voice key with an in-memory HTTPS handler."""
import io
import pathlib
import runpy
import unittest
import urllib.request
from email.message import Message
from unittest.mock import patch
from urllib.response import addinfourl


check = runpy.run_path(str(pathlib.Path(__file__).resolve().parents[1] / "set-voice-key.py"))["check"]


class VoiceKeyTest(unittest.TestCase):
    def test_only_the_models_endpoint_gets_a_request(self):
        requests = []

        class Models(urllib.request.HTTPSHandler):
            def https_open(self, request):
                requests.append(request)
                headers = Message()
                headers["Location"] = "https://example.com/"
                response = addinfourl(io.BytesIO(), headers, request.full_url, 302)
                response.msg = "Found"
                return response

        build = urllib.request.build_opener

        def offline(*handlers):
            return build(urllib.request.ProxyHandler({}), Models(), *handlers)

        with patch.object(urllib.request, "_opener", None), patch.object(urllib.request, "build_opener", offline):
            models, problem = check("stand-in")
        self.assertEqual(len(requests), 1)
        self.assertEqual(requests[0].get_header("Authorization"), "Bearer stand-in")
        self.assertIsNone(models)
        self.assertIn("302", problem)


if __name__ == "__main__":
    unittest.main()
