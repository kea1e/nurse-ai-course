#!/usr/bin/env python3
"""Playwright smoke test. Use an isolated Supabase test account with a checklist."""
import argparse
import json
import secrets
from pathlib import Path
from urllib.request import Request, urlopen

from playwright.sync_api import expect, sync_playwright

from sync_content import load_env


def auth_request(env, path, payload, admin=False, method='POST'):
    key = env['SUPABASE_SERVICE_ROLE_KEY' if admin else 'SUPABASE_ANON_KEY']
    headers = {'apikey': key, 'Content-Type': 'application/json'}
    if admin and not key.startswith('sb_secret_'):
        headers['Authorization'] = f'Bearer {key}'
    req = Request(env['SUPABASE_URL'].rstrip('/') + '/auth/v1/' + path,
                  data=json.dumps(payload).encode(), headers=headers, method=method)
    with urlopen(req, timeout=10) as response:
        return json.load(response)


def sign_in(page, email, password):
    page.get_by_label('Email address').fill(email)
    page.get_by_label('Password', exact=True).fill(password)
    page.get_by_role('button', name='Sign in', exact=True).click()


def verify_password_gate(page, env):
    email, old = env['TEST_USER_EMAIL'], env['TEST_USER_PASSWORD']
    assert email == 'reese+nursecourse-test@example.com', 'Refusing to mutate a non-test account'
    user = auth_request(env, 'token?grant_type=password', {'email': email, 'password': old})['user']
    endpoint = 'admin/users/' + user['id']
    new = secrets.token_urlsafe(24)
    auth_request(env, endpoint, {'user_metadata': {'must_change_password': True}}, admin=True, method='PUT')
    try:
        sign_in(page, email, old)
        expect(page.get_by_role('heading', name='Choose your own password')).to_be_visible()
        expect(page.get_by_role('navigation', name='Course')).to_have_count(0)
        expect(page.get_by_role('complementary', name='Course assistant')).to_have_count(0)
        page.get_by_label('New password', exact=True).fill(new)
        page.get_by_label('Confirm new password', exact=True).fill(new)
        page.get_by_role('button', name='Save password').click()
        expect(page.get_by_role('heading', name='Your learning plan')).to_be_visible()
        page.get_by_role('link', name='Settings', exact=True).click()
        expect(page.get_by_role('heading', name='Change password')).to_be_visible()
        page.get_by_role('button', name='Sign out').click()
        expect(page.get_by_role('heading', name='Sign in', exact=True)).to_be_visible()
        sign_in(page, email, new)
        expect(page.get_by_role('heading', name='Your learning plan')).to_be_visible()
        print('Required password change and re-login with the new password passed')
    finally:
        auth_request(env, endpoint, {'password': old, 'user_metadata': {'must_change_password': False}}, admin=True, method='PUT')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('url')
    parser.add_argument('--secrets', type=Path, default=Path('~/.hermes/secrets/nurse-course-supabase.env').expanduser())
    parser.add_argument('--module', help='Expected module title; omit for a signed-out smoke test only')
    parser.add_argument('--screenshots', type=Path)
    args = parser.parse_args()
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        page = browser.new_page(viewport={'width': 1440, 'height': 1000})
        errors = []
        private_requests = []
        page.on('pageerror', lambda error: errors.append(str(error)))
        page.on('request', lambda request: private_requests.append(request.url) if '/rest/v1/' in request.url else None)
        page.goto(args.url.rstrip('/') + '/#/glossary', wait_until='networkidle')
        expect(page.get_by_role('heading', name='Sign in', exact=True)).to_be_visible()
        expect(page.get_by_role('navigation', name='Course')).to_have_count(0)
        expect(page.get_by_role('heading', name='Glossary')).to_have_count(0)
        expect(page.get_by_role('complementary', name='Course assistant')).to_have_count(0)
        assert not private_requests, 'Signed-out visit requested protected data'
        print('Signed-out direct link: login only; no course data requests')
        if args.screenshots:
            page.screenshot(path=args.screenshots / 'login-desktop.png', full_page=True)
        mobile = browser.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
        mobile.goto(args.url, wait_until='networkidle')
        expect(mobile.get_by_role('heading', name='Sign in', exact=True)).to_be_visible()
        assert mobile.evaluate('document.documentElement.scrollWidth === document.documentElement.clientWidth')
        if args.screenshots:
            mobile.screenshot(path=args.screenshots / 'login-mobile.png', full_page=True)
        mobile.close()
        if args.module:
            env = load_env(args.secrets)
            rest = env['SUPABASE_URL'].rstrip('/') + '/rest/v1/modules?select=id'
            with urlopen(Request(rest, headers={'apikey': env['SUPABASE_ANON_KEY']}), timeout=10) as response:
                assert response.status == 200 and json.load(response) == [], 'Anonymous REST returned module rows'
            print('Anonymous module REST: HTTP 200, []')
            sign_in(page, env['TEST_USER_EMAIL'], env['TEST_USER_PASSWORD'])
            expect(page.get_by_role('heading', name='Your learning plan')).to_be_visible()
            module = page.get_by_role('list').filter(has=page.get_by_role('heading', name=args.module)).get_by_role('link', name=args.module, exact=True)
            expect(module).to_be_visible()
            expect(page.get_by_role('complementary', name='Course assistant')).to_be_visible()
            if args.screenshots:
                page.screenshot(path=args.screenshots / 'dashboard-desktop.png', full_page=True)
            module.click()
            box = page.get_by_role('checkbox').first
            expect(box).to_be_enabled()
            original = box.is_checked()
            with page.expect_response(lambda response: '/rest/v1/progress' in response.url and response.request.method == 'POST') as saved:
                box.set_checked(not original)
            assert saved.value.ok, 'Progress write failed'
            expect(page.get_by_text('Progress saved.')).to_be_visible()
            page.reload()
            expect(box).to_be_checked(checked=not original)
            if args.screenshots:
                page.screenshot(path=args.screenshots / 'module-desktop.png', full_page=True)
            with page.expect_response(lambda response: '/rest/v1/progress' in response.url and response.request.method == 'POST') as restored:
                box.set_checked(original)
            assert restored.value.ok, 'Could not restore original checklist state'
            expect(page.get_by_text('Progress saved.')).to_be_visible()
            page.get_by_role('link', name='Datasets', exact=True).click()
            expect(page.get_by_role('heading', name='Practice datasets')).to_be_visible()
            page.get_by_role('link', name='Glossary', exact=True).click()
            expect(page.get_by_role('heading', name='Glossary')).to_be_visible()
            page.get_by_role('link', name='Settings', exact=True).click()
            expect(page.get_by_role('heading', name='Change password')).to_be_visible()
            page.get_by_role('button', name='Sign out').click()
            expect(page.get_by_role('heading', name='Sign in', exact=True)).to_be_visible()
            expect(page.get_by_role('complementary', name='Course assistant')).to_have_count(0)
            print('Password login, dashboard, authenticated routes, persisted checklist, and sign-out passed')
            verify_password_gate(page, env)
        assert not errors, 'Browser JavaScript errors detected'


if __name__ == '__main__':
    main()
