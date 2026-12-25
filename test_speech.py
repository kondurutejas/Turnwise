import json
import subprocess
from unittest import TestCase
from unittest.mock import patch
import transcription as st


class SpeechTests(TestCase):
    def test_bad_request(self):
        for body,mode in [(b'', 'auto'),(b'123','other')]:
            with self.assertRaises(ValueError):
                st.run(body,mode)

    @patch("transcription.ready",return_value=False)
    def test_no_model(self,_):
        with self.assertRaisesRegex(ValueError,"missing"):
            st.run(b"123","en")

    @patch("transcription.ready",return_value=True)
    @patch("transcription.subprocess.run")
    def test_local_only(self,proc,_):
        for mode in st.MODES:
            sample={"segments":[{"text":"మీకు ఏ సమస్య వస్తోంది?"}]}
            proc.return_value.stdout=json.dumps(sample).encode()
            self.assertEqual(st.run(b"test",mode),sample)
            self.assertEqual(proc.call_args.kwargs["input"],b"test")
            self.assertEqual(proc.call_args.kwargs["env"]["HF_HUB_OFFLINE"],"1")
            self.assertEqual(proc.call_args.args[0][-1],mode)

    @patch("transcription.ready",return_value=True)
    @patch("transcription.subprocess.run")
    def test_bad_audio(self,proc,_):
        proc.return_value.stdout=b'{"error":"No speech"}'
        with self.assertRaisesRegex(ValueError,"No speech"):
            st.run(b"test","en")
        proc.side_effect=subprocess.TimeoutExpired("worker",900)
        with self.assertRaisesRegex(ValueError,"timed out"):
            st.run(b"test","te")
