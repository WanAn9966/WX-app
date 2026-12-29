import importlib.machinery
from pathlib import Path
import unittest
from unittest.mock import Mock, patch


launcher = importlib.machinery.SourceFileLoader(
    "open_workbench", str(Path(__file__).with_name("open-workbench.pyw"))
).load_module()


class WorkbenchLauncherTest(unittest.TestCase):
    def test_reuses_healthy_workbench(self):
        with patch.object(launcher, "board_ready", return_value=True), \
             patch.object(launcher.subprocess, "Popen") as start, \
             patch.object(launcher.webbrowser, "open", return_value=True) as browser:
            launcher.open_workbench("owner@example.org")
        start.assert_not_called()
        browser.assert_called_once_with(launcher.WORKBENCH_URL)

    def test_restores_tunnel_before_opening_browser(self):
        process = Mock()
        process.poll.return_value = None
        with patch.object(launcher, "board_ready", side_effect=[False, False, True]), \
             patch.object(launcher.shutil, "which", return_value="ssh.exe"), \
             patch.object(launcher.subprocess, "Popen", return_value=process) as start, \
             patch.object(launcher.time, "sleep"), \
             patch.object(launcher.webbrowser, "open", return_value=True) as browser:
            launcher.open_workbench("owner@example.org")
        command = start.call_args.args[0]
        self.assertIn("127.0.0.1:13217:127.0.0.1:3217", command)
        self.assertIn("StrictHostKeyChecking=yes", command)
        process.terminate.assert_not_called()
        browser.assert_called_once_with(launcher.WORKBENCH_URL)

    def test_connection_failure_produces_actionable_error(self):
        process = Mock()
        process.poll.return_value = 255
        with patch.object(launcher, "board_ready", return_value=False), \
             patch.object(launcher.shutil, "which", return_value="ssh.exe"), \
             patch.object(launcher.subprocess, "Popen", return_value=process), \
             patch.object(launcher.webbrowser, "open") as browser:
            with self.assertRaisesRegex(RuntimeError, "私有连接"):
                launcher.open_workbench("owner@example.org")
        browser.assert_not_called()

    def test_only_accepts_host_as_the_connection_target(self):
        with patch.object(launcher.subprocess, "Popen") as start:
            with self.assertRaises(ValueError):
                launcher.open_workbench("-oProxyCommand=test")
        start.assert_not_called()


if __name__ == "__main__":
    unittest.main()
