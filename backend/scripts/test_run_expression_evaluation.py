"""Offline supervisor tests. Only synthetic subprocesses; no Maven, credentials or network."""
import importlib.util
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

MODULE = Path(__file__).with_name('run_expression_evaluation.py')
spec = importlib.util.spec_from_file_location('supervisor', MODULE)
supervisor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(supervisor)


class SupervisorTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='expression-supervisor-test-')
        self.root = Path(self.temp.name)
        self.output = self.root / 'results'
        self.evidence = self.root / 'process-evidence'

    def tearDown(self):
        self.temp.cleanup()

    def record(self, name):
        return json.loads((self.evidence / name).read_text())

    def journal(self, state='ATTEMPT_RESERVED'):
        directory = self.output / 'attempts'
        directory.mkdir(parents=True)
        supervisor.write_new(directory / '01.json', dict(planId=supervisor.SIX_PLAN, caseId='D-old', attempt=1, sequence=1, state=state))

    def test_success_records_exit_and_final_state_and_preserves_partial_results(self):
        self.journal()
        partial = self.output / 'D-old.json'
        partial.write_text('synthetic preserved partial result')
        status = supervisor.supervise([sys.executable, '-B', '-c', 'raise SystemExit(0)'], self.output,
                                      self.evidence, supervisor.child_environment())
        self.assertEqual(status, 0)
        record = self.record('process-exit.json')
        self.assertEqual(record['exitStatus'], 0)
        self.assertFalse(record['externalInterruptionObserved'])
        self.assertEqual(record['finalPersistedState']['attempts'][0]['state'], 'ATTEMPT_RESERVED')
        self.assertEqual(partial.read_text(), 'synthetic preserved partial result')
        self.assertTrue((self.evidence / 'process-started.json').exists())
        self.assertEqual((self.evidence / 'process-exit.json').stat().st_mode & 0o777, 0o600)

    def test_nonzero_exit_never_retries_and_existing_evidence_blocks_relaunch(self):
        status = supervisor.supervise([sys.executable, '-B', '-c', 'raise SystemExit(7)'], self.output,
                                      self.evidence, supervisor.child_environment())
        self.assertEqual(status, 7)
        before = (self.evidence / 'process-exit.json').read_bytes()
        with patch.object(supervisor.subprocess, 'Popen') as dispatch:
            with self.assertRaises(FileExistsError):
                supervisor.supervise(['never executed'], self.output, self.evidence, {})
            dispatch.assert_not_called()
        self.assertEqual(before, (self.evidence / 'process-exit.json').read_bytes())

    def test_launch_failure_is_consumed_without_arbitrary_error_text(self):
        with patch.object(supervisor.subprocess, 'Popen', side_effect=OSError('SYNTHETIC_SECRET')) as dispatch:
            with self.assertRaises(OSError):
                supervisor.supervise(['not-a-command'], self.output, self.evidence, {})
            self.assertEqual(dispatch.call_count, 1)
        record = self.record('supervisor-failure.json')
        self.assertIsNone(record['exitStatus'])
        self.assertNotIn('SYNTHETIC_SECRET', json.dumps(record))
        self.assertTrue((self.evidence / 'launch-reserved.json').exists())

    def test_exited_launcher_cannot_leave_an_owned_descendant_running(self):
        ready = self.root / 'descendant-ready'
        stopped = self.root / 'descendant-stopped'
        # A child that outlives its launcher models a forked Surefire JVM.
        descendant = ('import pathlib,signal,time; '
                      'signal.signal(signal.SIGTERM,signal.SIG_IGN); '
                      'pathlib.Path(' + repr(str(ready)) + ').touch(); time.sleep(30); '
                      'pathlib.Path(' + repr(str(stopped)) + ').touch()')
        launcher = ('import subprocess,sys,time,pathlib; '
                    'subprocess.Popen([sys.executable,"-B","-c",' + repr(descendant) + ']); '
                    'p=pathlib.Path(' + repr(str(ready)) + '); '
                    'exec("while not p.exists(): time.sleep(0.01)"); raise SystemExit(7)')
        try:
            status = supervisor.supervise([sys.executable, '-B', '-c', launcher], self.output,
                                          self.evidence, supervisor.child_environment())
            self.assertEqual(status, 7)
            pid = self.record('process-started.json')['pid']
            limit = time.monotonic() + 2
            alive = True
            while time.monotonic() < limit:
                try:
                    os.killpg(pid, 0)
                except ProcessLookupError:
                    alive = False
                    break
                time.sleep(0.02)
            self.assertFalse(alive, 'owned process group survived its launcher')
            self.assertFalse(stopped.exists())
        finally:
            started = self.evidence / 'process-started.json'
            if started.exists():
                try:
                    os.killpg(json.loads(started.read_text())['pid'], signal.SIGKILL)
                except ProcessLookupError:
                    pass

    def plan_approval(self, plan):
        revision = 'a' * 40
        fixture = self.root / 'repo/backend/src/test/resources/expression/evaluation-v1.json'
        fixture.parent.mkdir(parents=True, exist_ok=True)
        fixture.write_text('{}')
        value = dict(approved=True, provider='xai', model='grok-4.7', planId=plan,
                     maxRequests=len(supervisor.PLANS[plan]), maxOutputTokens=1024,
                     syntheticDataOnly=True, dedicatedEvaluationKey=True, mode='informed-cost',
                     acknowledgeUncertainReasoningCharges=True, acknowledgeNoGuaranteedUsdLimit=True,
                     caseOrder=list(supervisor.PLANS[plan]), requestSha256={case:'0'*64 for case in supervisor.PLANS[plan]},
                     guidanceRevisions=(dict(previous=supervisor.ORIGINAL_REVISION,updated=revision) if plan==supervisor.SIX_PLAN
                                        else dict(baseline=supervisor.BASELINE_REVISION,candidate=supervisor.CANDIDATE_REVISION)),
                     revision=revision,fixtureSha256=supervisor.hashlib.sha256(fixture.read_bytes()).hexdigest(),
                     planSha256='b'*64,directory=str(self.output.resolve()))
        return value

    def test_each_fixed_plan_requires_matching_order_count_provenance_and_fingerprints(self):
        for plan in supervisor.PLANS:
            value = self.plan_approval(plan)
            path = self.root / ('approval-' + plan + '.json')
            def read(candidate):
                path.write_text(json.dumps(candidate)); path.chmod(0o600)
                with patch.object(supervisor,'REPO',self.root/'repo'), patch.dict(os.environ,{'XAI_EVALUATION_API_KEY':'xai-SYNTHETIC_ONLY'},clear=True), patch.object(supervisor.subprocess,'check_output',side_effect=[('a'*40+'\n').encode(),b'']):
                    return supervisor.approved(path,plan)
            self.assertEqual(read(value)[0]['maxRequests'],len(supervisor.PLANS[plan]))
            other = supervisor.TWO_PLAN if plan==supervisor.SIX_PLAN else supervisor.SIX_PLAN
            variants=[dict(value,planId=other),dict(value,maxRequests=len(supervisor.PLANS[other])),
                      dict(value,caseOrder=list(reversed(value['caseOrder']))),dict(value,requestSha256={}),
                      dict(value,guidanceRevisions={}),dict(value,revision='c'*40),dict(value,fixtureSha256='c'*64)]
            for field in ('planId','caseOrder','requestSha256','guidanceRevisions','maxRequests'):
                candidate=dict(value);candidate.pop(field);variants.append(candidate)
            for candidate in variants:
                with self.assertRaises(supervisor.Refused): read(candidate)
        self.assertFalse(self.output.exists())
        self.assertFalse(self.evidence.exists())

    def test_supervisor_cli_binds_selected_fixed_plan_to_java_entry_point(self):
        for plan in supervisor.PLANS:
            with patch.object(sys,'argv',['run_expression_evaluation.py','--plan',plan,'--approval',str(self.root/'fixture.json')]), patch.object(supervisor,'approved',return_value=({'mode':'informed-cost'},self.output,'fixture-only')), patch.object(supervisor,'supervise',return_value=0) as launch:
                self.assertEqual(supervisor.main(),0)
                command=launch.call_args.args[0]
                self.assertIn('-Dexpression.plan='+plan,command)
                self.assertIn('-Dtest=ApprovedExpressionEvaluation',command)
                self.assertIn('-Dsurefire.rerunFailingTestsCount=0',command)
                self.assertIn('-Djdk.httpclient.disableRetryConnect=true',command)
                self.assertEqual(launch.call_args.kwargs['plan_id'],plan)

    def test_two_case_journal_and_process_exit_are_bound_to_selected_plan(self):
        directory=self.output/'attempts';directory.mkdir(parents=True)
        supervisor.write_new(directory/'01.json',dict(planId=supervisor.TWO_PLAN,caseId='L-baseline',attempt=1,sequence=1,state='ATTEMPT_RESERVED'))
        self.assertEqual(supervisor.final_states(self.output,supervisor.TWO_PLAN)['attempts'][0]['caseId'],'L-baseline')
        self.assertEqual(supervisor.final_states(self.output,supervisor.SIX_PLAN)['journalInspection'],'INVALID_OR_UNREADABLE')
        supervisor.supervise([sys.executable,'-B','-c','raise SystemExit(0)'],self.output,self.evidence,supervisor.child_environment(),plan_id=supervisor.TWO_PLAN)
        self.assertEqual(self.record('process-exit.json')['planId'],supervisor.TWO_PLAN)
        self.assertEqual(self.record('process-exit.json')['finalPersistedState']['attempts'][0]['attempt'],1)
        supervisor.write_new(directory/'03.json',dict(planId=supervisor.TWO_PLAN,caseId='L-candidate',attempt=3,sequence=1,state='ATTEMPT_RESERVED'))
        self.assertEqual(supervisor.final_states(self.output,supervisor.TWO_PLAN)['journalInspection'],'INVALID_OR_UNREADABLE')

    def test_atomic_write_never_replaces_records(self):
        path = self.root / 'record.json'
        supervisor.write_new(path, {'state': 'RESERVED'})
        saved = path.read_bytes()
        with self.assertRaises(FileExistsError):
            supervisor.write_new(path, {'state': 'REPLACEMENT'})
        self.assertEqual(saved, path.read_bytes())
        self.assertFalse(list(self.root.glob('.pending-*')))

    def test_partial_publication_failure_is_closed_and_preserves_existing_evidence(self):
        path = self.root / 'new-record.json'
        with patch.object(supervisor.os, 'link', side_effect=OSError('synthetic publication failure')):
            with self.assertRaises(OSError):
                supervisor.write_new(path, {'state': 'RESERVED'})
        self.assertFalse(path.exists())
        self.assertFalse(list(self.root.glob('.pending-*')))
        # Abruptly interrupted temp writes are not interpreted as journal checkpoints.
        self.journal()
        (self.output / 'attempts/.pending-crash.json').write_text('{"partial":')
        self.assertEqual(supervisor.final_states(self.output)['attempts'][0]['state'], 'ATTEMPT_RESERVED')
        (self.output / 'attempts/02.json').write_text('{"partial":')
        self.assertEqual(supervisor.final_states(self.output)['journalInspection'], 'INVALID_OR_UNREADABLE')

    def test_only_closed_journal_fields_are_copied(self):
        self.journal()
        path = self.output / 'attempts/01.json'
        data = json.loads(path.read_text())
        data.update(raw='DO_NOT_COPY', unknown='DO_NOT_COPY', usage={'unknown': 'DO_NOT_COPY'})
        path.write_text(json.dumps(data))
        result = supervisor.final_states(self.output)
        self.assertNotIn('DO_NOT_COPY', json.dumps(result))
        self.assertEqual(result['journalInspection'], 'READ')
        for variation in ({'state': 'UNKNOWN_SECRET'}, {'caseId': []}, {'attempt': True}, {'sequence': 7}):
            path.write_text(json.dumps(dict(data, **variation)))
            self.assertEqual(supervisor.final_states(self.output), {'journalInspection': 'INVALID_OR_UNREADABLE', 'attempts': []})

    def test_duplicate_journal_sequence_is_not_inferred_as_valid(self):
        self.journal()
        (self.output / 'attempts/duplicate.json').write_bytes((self.output / 'attempts/01.json').read_bytes())
        self.assertEqual(supervisor.final_states(self.output)['journalInspection'], 'INVALID_OR_UNREADABLE')

    def test_missing_journal_is_unknown_not_a_claim_of_zero_dispatches(self):
        self.assertEqual(supervisor.final_states(self.output), {'journalInspection': 'UNAVAILABLE', 'attempts': []})

    def test_environment_excludes_production_credentials_and_jvm_injection(self):
        with patch.dict(os.environ, {'XAI_API_KEY': 'DO_NOT_COPY', 'OPENAI_API_KEY': 'DO_NOT_COPY',
                                   'JAVA_TOOL_OPTIONS': 'DO_NOT_COPY', 'JDK_JAVA_OPTIONS': 'DO_NOT_COPY',
                                   'XAI_EVALUATION_API_KEY': 'DO_NOT_COPY'}, clear=True):
            self.assertEqual(supervisor.child_environment(), {})
            self.assertEqual(supervisor.child_environment('fixture-only'), {'XAI_EVALUATION_API_KEY': 'fixture-only'})

    def test_unapproved_input_cannot_launch_any_child(self):
        approval = self.root / 'approval.json'
        supervisor.write_new(approval, {'approved': False})
        with patch.object(supervisor.subprocess, 'Popen') as dispatch:
            with self.assertRaises(supervisor.Refused):
                supervisor.approved(approval)
            dispatch.assert_not_called()
        self.assertFalse(self.evidence.exists())
        self.assertFalse(self.output.exists())

    def assert_signal_forwarded(self, number):
        # A separate, owned wrapper process allows real signal handling without touching this test runner.
        self.journal()
        ready = self.root / 'child-ready'
        child_code = ('import signal,time,pathlib; signal.signal(signal.SIGTERM,signal.SIG_IGN); '
                      'signal.signal(signal.SIGINT,signal.SIG_IGN); '
                      'pathlib.Path(' + repr(str(ready)) + ').touch(); time.sleep(30)')
        driver = ('import importlib.util,pathlib,sys; '
                  's=importlib.util.spec_from_file_location("supervisor",' + repr(str(MODULE)) + '); '
                  'm=importlib.util.module_from_spec(s);s.loader.exec_module(m); '
                  'sys.exit(m.supervise(' + repr([sys.executable, '-B', '-c', child_code]) + ',pathlib.Path(' +
                  repr(str(self.output)) + '),pathlib.Path(' + repr(str(self.evidence)) +
                  '),m.child_environment(),interruption_grace=0.15))')
        child = subprocess.Popen([sys.executable, '-B', '-c', driver], env=supervisor.child_environment(),
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            limit = time.monotonic() + 5
            while not ready.exists() and child.poll() is None and time.monotonic() < limit:
                time.sleep(0.01)
            self.assertTrue(ready.exists())
            child.send_signal(number)
            self.assertEqual(child.wait(timeout=5), 128 + number)
            record = self.record('process-exit.json')
            self.assertTrue(record['externalInterruptionObserved'])
            self.assertEqual(record['wrapperSignal'], signal.Signals(number).name)
            self.assertEqual(record['exitStatus'], -signal.SIGKILL)
            self.assertEqual(record['finalPersistedState']['attempts'][0]['state'], 'ATTEMPT_RESERVED')
            self.assertEqual(self.record('forced-stop-requested.json')['signal'], 'SIGKILL')
        finally:
            if child.poll() is None:
                child.kill()
                child.wait()

    def test_sigterm_is_forwarded_only_to_own_child_and_recorded(self):
        self.assert_signal_forwarded(signal.SIGTERM)

    def test_sigint_is_forwarded_only_to_own_child_and_recorded(self):
        self.assert_signal_forwarded(signal.SIGINT)


if __name__ == '__main__':
    unittest.main()
