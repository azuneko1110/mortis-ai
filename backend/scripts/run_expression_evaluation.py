#!/usr/bin/env python3
"""Foreground, one-shot supervisor for an independently approved evaluation. Never creates approvals."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import signal
import subprocess
import time
import uuid

SIX_PLAN = 'EXPRESSION_STYLE_AB_V1'
TWO_PLAN = 'LIGHT_NOVEL_TAG_CLOSURE_AB_V1'
PLANS = {
    SIX_PLAN: ('D-old', 'D-new', 'R-new', 'R-old', 'L-old', 'L-new'),
    TWO_PLAN: ('L-baseline', 'L-candidate'),
}
BASELINE_REVISION = 'fc0e11c4f5b01c0d63f2c7975b612b554c671a64'
CANDIDATE_REVISION = '677ff6a5487632cac79df40e61449e0154616256'
ORIGINAL_REVISION = 'a8e2c45efbe625aab63a58871e7ba15f8ee51e64'
STATES = frozenset(('ATTEMPT_RESERVED', 'PROVIDER_DISPATCH_INITIATED', 'COMPLETED_RESPONSE_OBSERVED',
                   'USAGE_COST_CAPTURED', 'RESULT_PERSISTED', 'HANDLED_FAILURE_PERSISTED'))
REPO = Path(__file__).resolve().parents[2]


class Refused(Exception):
    pass


def sync_directory(path):
    fd = os.open(path, os.O_RDONLY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def write_new(path, value):
    temporary = path.parent / ('.pending-' + uuid.uuid4().hex)
    try:
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'w') as stream:
            json.dump(value, stream, indent=2)
            stream.write('\n')
            stream.flush()
            os.fsync(stream.fileno())
        os.link(temporary, path)  # Atomic, exclusive publication; never replace old evidence.
        sync_directory(path.parent)
    finally:
        if temporary.exists():
            temporary.unlink()
            sync_directory(path.parent)


def private_owned(path):
    state = path.stat()
    if path.is_symlink() or state.st_uid != os.getuid() or state.st_mode & 0o077:
        raise Refused('Private owned path required.')


def child_environment(key=None):
    # Do not inherit Production credentials or JVM option/debug injection variables.
    env = {name: os.environ[name] for name in ('PATH', 'HOME', 'JAVA_HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'TERM')
           if name in os.environ}
    if key is not None:
        env['XAI_EVALUATION_API_KEY'] = key
    return env


def pairs(items):
    value = {}
    for key, item in items:
        if key in value:
            raise Refused('Duplicate approval field.')
        value[key] = item
    return value


def approved(path, plan_id=SIX_PLAN):
    if plan_id not in PLANS:
        raise Refused('Explicit supported expression plan required.')
    private_owned(path)
    if path.stat().st_size > 32768:
        raise Refused('Invalid approval.')
    a = json.loads(path.read_bytes(), object_pairs_hook=pairs)
    if type(a) is not dict:
        raise Refused('Invalid approval.')
    fixed = dict(approved=True, provider='xai', model='grok-4.7', planId=plan_id, maxRequests=len(PLANS[plan_id]), maxOutputTokens=1024,
                 syntheticDataOnly=True, dedicatedEvaluationKey=True)
    if any(type(a.get(k)) is not type(v) or a.get(k) != v for k, v in fixed.items()):
        raise Refused('Explicit independent plan-specific approval required.')
    if a.get('caseOrder') != list(PLANS[plan_id]):
        raise Refused('Approval case order does not match the fixed plan.')
    hashes = a.get('requestSha256')
    if type(hashes) is not dict or set(hashes) != set(PLANS[plan_id]) or any(
            type(value) is not str or len(value) != 64 or any(c not in '0123456789abcdef' for c in value)
            for value in hashes.values()):
        raise Refused('Exact reviewed request fingerprints required.')
    expected_revisions = (dict(previous=ORIGINAL_REVISION, updated=a.get('revision')) if plan_id == SIX_PLAN
                          else dict(baseline=BASELINE_REVISION, candidate=CANDIDATE_REVISION))
    if a.get('guidanceRevisions') != expected_revisions:
        raise Refused('Approval guidance provenance does not match the fixed plan.')
    mode = a.get('mode')
    if mode == 'informed-cost':
        if a.get('acknowledgeUncertainReasoningCharges') is not True or a.get('acknowledgeNoGuaranteedUsdLimit') is not True:
            raise Refused('Explicit informed-cost acknowledgments required.')
    elif mode != 'strict-budget':
        raise Refused('Explicit supported cost mode required.')
    # Full strict/informed schema and computed plan are checked again by the unchanged Java gate.
    rev = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=REPO, env=child_environment()).decode().strip()
    clean = subprocess.check_output(['git', 'status', '--porcelain'], cwd=REPO, env=child_environment())
    fixture = REPO / 'backend/src/test/resources/expression/evaluation-v1.json'
    if clean or a.get('revision') != rev or a.get('fixtureSha256') != hashlib.sha256(fixture.read_bytes()).hexdigest():
        raise Refused('Approval must match the reviewed clean source and fixture.')
    if not isinstance(a.get('planSha256'), str) or len(a['planSha256']) != 64 or any(c not in '0123456789abcdef' for c in a['planSha256']):
        raise Refused('Invalid plan fingerprint.')
    output = Path(a['directory'])
    if not output.is_absolute() or output != output.resolve() or output.exists():
        raise Refused('New absolute output directory required.')
    private_owned(output.parent)
    key = os.environ.get('XAI_EVALUATION_API_KEY', '')
    if not key.startswith('xai-') or len(key) <= 4 or any(ord(c) < 33 or ord(c) > 126 for c in key):
        raise Refused('Invalid dedicated evaluation credential.')
    return a, output, key


def final_states(output, plan_id=SIX_PLAN):
    if plan_id not in PLANS:
        return dict(journalInspection='INVALID_OR_UNREADABLE', attempts=[])
    directory = output / 'attempts'
    if not directory.is_dir():
        return dict(journalInspection='UNAVAILABLE', attempts=[])
    last = {}
    seen = set()
    try:
        for path in directory.glob('*.json'):
            if path.name.startswith('.'):
                continue
            data = json.loads(path.read_bytes(), object_pairs_hook=pairs)
            if type(data) is not dict:
                raise Refused('Invalid journal.')
            case, attempt, seq, state = (data.get(k) for k in ('caseId', 'attempt', 'sequence', 'state'))
            if type(case) is not str or type(state) is not str or case not in PLANS[plan_id] or type(attempt) is not int or not 1 <= attempt <= len(PLANS[plan_id]) or type(seq) is not int or not 1 <= seq <= 6 or state not in STATES:
                raise Refused('Invalid journal.')
            if data.get('planId') != plan_id or case != PLANS[plan_id][attempt-1]:
                raise Refused('Journal does not match selected plan.')
            if (attempt, seq) in seen:
                raise Refused('Ambiguous journal.')
            seen.add((attempt, seq))
            previous = last.get(attempt)
            if previous is not None and case != previous['caseId']:
                raise Refused('Ambiguous journal.')
            if previous is None or seq > previous['sequence']:
                last[attempt] = dict(caseId=case, attempt=attempt, sequence=seq, state=state)
        return dict(journalInspection='READ', attempts=[last[key] for key in sorted(last)])
    except (ValueError, OSError, Refused, TypeError):
        return dict(journalInspection='INVALID_OR_UNREADABLE', attempts=[])


def supervise(command, output, evidence, environment, *, cwd=None, interruption_grace=3, plan_id=SIX_PLAN):
    if plan_id not in PLANS:
        raise Refused('Explicit supported expression plan required.')
    evidence.mkdir(mode=0o700)  # One-shot launch barrier, including process-start failures.
    sync_directory(evidence.parent)
    write_new(evidence / 'launch-reserved.json', dict(planId=plan_id, state='LAUNCH_RESERVED', observedAtUtc=datetime.now(timezone.utc).isoformat()))
    child = None
    observed_signal = None
    signal_at = None
    handlers = {}
    group_cleanup = None

    def stop_owned_group():
        nonlocal group_cleanup
        if child is not None and group_cleanup is None:
            try:
                os.killpg(child.pid, signal.SIGKILL)
                group_cleanup = 'STOP_REQUESTED'
            except ProcessLookupError:
                group_cleanup = 'ALREADY_ABSENT'


    def interrupted(number, _frame):
        nonlocal observed_signal, signal_at
        if observed_signal is None:
            observed_signal = number
            signal_at = time.monotonic()
            try:
                write_new(evidence / 'interruption-observed.json', dict(state='INTERRUPTION_OBSERVED', signal=signal.Signals(number).name))
            except OSError:
                pass
        if child is not None and group_cleanup is None:
            try:
                os.killpg(child.pid, number)  # Only the new session created below, never existing applications.
            except ProcessLookupError:
                pass

    try:
        for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
            handlers[number] = signal.signal(number, interrupted)
        fd = os.open(evidence / 'console.log', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
        with os.fdopen(fd, 'wb') as console:
            if observed_signal is not None:
                raise Refused('Interrupted before process start.')
            child = subprocess.Popen(command, cwd=cwd, env=environment, stdout=console, stderr=subprocess.STDOUT,
                                     start_new_session=True)
            write_new(evidence / 'process-started.json', dict(planId=plan_id, state='PROCESS_STARTED', pid=child.pid,
                      observedAtUtc=datetime.now(timezone.utc).isoformat()))
            while True:
                try:
                    status = child.wait(timeout=0.1)
                    break
                except subprocess.TimeoutExpired:
                    if observed_signal is not None and time.monotonic() - signal_at >= interruption_grace:
                        write_new(evidence / 'forced-stop-requested.json', dict(state='FORCED_STOP_REQUESTED', signal='SIGKILL'))
                        stop_owned_group()
                        status = child.wait()
                        break
            # Maven may exit before its forked test JVM. Never leave that owned group running.
            stop_owned_group()
            console.flush()
            os.fsync(console.fileno())
        record = dict(planId=plan_id, state='PROCESS_EXIT_OBSERVED', exitStatus=status,
                      externalInterruptionObserved=observed_signal is not None,
                      wrapperSignal=signal.Signals(observed_signal).name if observed_signal else 'NONE',
                      childGroupCleanup=group_cleanup,
                      observedAtUtc=datetime.now(timezone.utc).isoformat(), finalPersistedState=final_states(output, plan_id))
        write_new(evidence / 'process-exit.json', record)
        return 128 + observed_signal if observed_signal else status if status >= 0 else 128 - status
    except Exception:
        stop_owned_group()
        if child is not None and child.poll() is None:
            child.wait()
        # Only closed metadata; never persist exception messages or arbitrary command/environment data.
        try:
            write_new(evidence / 'supervisor-failure.json', dict(planId=plan_id, state='SUPERVISOR_FAILURE',
                exitStatus=child.returncode if child else None,
                externalInterruptionObserved=observed_signal is not None, childGroupCleanup=group_cleanup,
                finalPersistedState=final_states(output, plan_id)))
        except OSError:
            pass
        raise
    finally:
        # Also stop surviving descendants after a launcher exit or supervisor failure.
        stop_owned_group()
        if child is not None and child.poll() is None:
            child.wait()
        for number, handler in handlers.items():
            signal.signal(number, handler)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--approval', required=True, type=Path)
    parser.add_argument('--plan', required=True, choices=tuple(PLANS))
    args = parser.parse_args()
    try:
        approval, output, key = approved(args.approval, args.plan)
        evidence = output.with_name(output.name + '.process-evidence')
        command = [str(REPO / 'backend/mvnw'), '-o', '-Dtest=ApprovedExpressionEvaluation', 'test',
            '-Dexpression.live=approved', '-Dexpression.plan=' + args.plan, '-Dexpression.costMode=' + approval['mode'],
            '-Dexpression.approval=' + str(args.approval.resolve()), '-Djdk.httpclient.disableRetryConnect=true',
            '-Djdk.httpclient.enableAllMethodRetry=false', '-Dsurefire.rerunFailingTestsCount=0',
            '-Dsurefire.reportNameSuffix=expression-supervised-' + uuid.uuid4().hex]
        return supervise(command, output, evidence, child_environment(key), cwd=REPO / 'backend', plan_id=args.plan)
    except (OSError, ValueError, KeyError, TypeError, Refused, subprocess.SubprocessError):
        print('Evaluation supervisor refused or stopped. Preserve evidence; no retry is authorized.')
        return 2


if __name__ == '__main__':
    raise SystemExit(main())
