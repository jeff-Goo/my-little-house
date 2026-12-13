"""Offline checks. No external CLI, credentials or user data needed."""
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import relay

class RelayTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        (self.root/'arcade').mkdir()
        (self.root/'arcade/test.js').write_text('public line\nexcluded line')
        expected = hashlib.sha256(b'public line').hexdigest()
        for p in (patch.object(relay, 'ROOT', self.root),
                  patch.object(relay, 'SOURCES', [('test.js', 1, 1, expected)]),
                  patch('sys.argv',['relay.py','--restore'])):
            p.start()
            self.addCleanup(p.stop)

    @patch('relay.subprocess.run')
    def test_round(self, call):
        call.side_effect = [subprocess.CompletedProcess([],0,text) for text in ('proposal','review')]
        relay.main()
        self.assertEqual(call.call_count,2)
        first, second = call.call_args_list
        self.assertNotEqual(first.kwargs['cwd'],second.kwargs['cwd'])
        for c in (first,second):
            self.assertIn('public line', c.kwargs['input'])
            self.assertNotIn('excluded line', c.kwargs['input'])
        self.assertIn('proposal',second.kwargs['input'])
        run, = (self.root/'.cowork-runs').iterdir()
        self.assertEqual((run/'Codex.md').read_text(),'review\n')
        self.assertEqual(json.loads((run/'events.jsonl').read_text().splitlines()[-1])['event'],'complete')

    @patch('relay.subprocess.run')
    def test_changed_source(self, call):
        (self.root/'arcade/test.js').write_text('changed')
        with self.assertRaises(SystemExit):
            relay.main()
        call.assert_not_called()

    @patch('relay.subprocess.run')
    def test_failure(self, call):
        call.return_value = subprocess.CompletedProcess([],1,'','private diagnostic')
        with self.assertRaises(SystemExit):
            relay.main()
        self.assertEqual(call.call_count,1)
        run, = (self.root/'.cowork-runs').iterdir()
        log = (run/'events.jsonl').read_text()
        self.assertNotIn('private diagnostic',log)
        self.assertEqual(json.loads(log.splitlines()[-1])['event'],'failed')

if __name__ == '__main__':
    unittest.main()
