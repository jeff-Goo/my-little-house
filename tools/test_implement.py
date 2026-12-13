"""Offline checks for implementation handoff, without a model call."""
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import implement

class CandidateTests(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name).resolve()
        self.target='arcade/demo.js'
        (self.root/'arcade').mkdir()
        (self.root/self.target).write_text('before\nexcluded')
        self.spec={'outputs':[self.target], 'brief':'Make a demo.',
                   'sources':[[self.target,1,1,implement.sha('before')]]}
        (self.root/'demo.json').write_text(json.dumps(self.spec))
        self.answer='@@FILE arcade/demo.js\nafter\n@@END\n@@NOTES\nDone.'
        for ctx in (patch.object(implement,'ROOT',self.root),
                    patch.object(implement,'JOBS',self.root),
                    patch.object(implement,'RUNS',self.root/'runs'),
                    patch('sys.argv',['implement.py','demo'])):
            ctx.start()
            self.addCleanup(ctx.stop)

    def test_allowed_paths(self):
        for path in ('../demo.js','arcade/../demo.js','arcade/file.house',
                     'arcade/keys.env','tools/nested/test.js','/tmp/file.js'):
            self.assertFalse(implement.allowed(path))

    def test_unexpected_and_incomplete(self):
        for answer in (self.answer+self.answer,'@@FILE arcade/demo.js\ntruncated',
                       self.answer.replace('demo.js','other.js'),self.answer+'\n@@FILE tools/x.js\n'):
            with self.assertRaises(ValueError):
                implement.extract(answer,[self.target])

    def test_no_transmission_after_change(self):
        (self.root/self.target).write_text('changed')
        with patch('implement.subprocess.run') as call, self.assertRaises(ValueError):
            implement.main()
        call.assert_not_called()

    def test_symlink_refused(self):
        path=self.root/'arcade'/'other.js'
        path.symlink_to(self.root/self.target)
        self.spec['sources'][0][0]='arcade/other.js'
        (self.root/'demo.json').write_text(json.dumps(self.spec))
        with self.assertRaises(ValueError):
            implement.packet('demo')

    def test_preview_local_only(self):
        with patch('sys.argv',['implement.py','demo','--preview']), patch('implement.subprocess.run') as call,patch('builtins.print') as output:
            implement.main()
        call.assert_not_called()
        self.assertNotIn('excluded',output.call_args.args[0])
        self.assertFalse((self.root/'runs').exists())

    def test_staged_not_applied(self):
        with patch('implement.subprocess.run',return_value=subprocess.CompletedProcess([],0,self.answer)) as call:
            implement.main()
        self.assertEqual(call.call_count,1)
        self.assertNotIn('excluded',call.call_args.kwargs['input'])
        self.assertNotEqual(call.call_args.kwargs['cwd'],str(self.root))
        run,=(self.root/'runs').iterdir()
        self.assertEqual((run/'candidate'/self.target).read_text(),'after\n')
        self.assertEqual((self.root/self.target).read_text(),'before\nexcluded')
        self.assertEqual(json.loads((run/'events.jsonl').read_text().splitlines()[-1])['stage'],'staged')

    def test_timeout_once(self):
        with patch('implement.subprocess.run',side_effect=subprocess.TimeoutExpired([],420)) as call, self.assertRaises(SystemExit):
            implement.main()
        self.assertEqual(call.call_count,1)
        run,=(self.root/'runs').iterdir()
        self.assertFalse((run/'candidate').exists())

if __name__=='__main__':
    unittest.main()
