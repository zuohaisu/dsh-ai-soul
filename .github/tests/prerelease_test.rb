require 'yaml'
require 'json'
require 'tmpdir'
require 'digest'
require 'open3'
require 'minitest/autorun'

class PrereleaseTest < Minitest::Test
  WORKFLOW = YAML.load_file(File.expand_path('../workflows/publish-npm.yml', __dir__))
  TAG = 'v1.0.0-rc.1'
  SOURCE = {
    event: 'push', conclusion: 'success', path: '.github/workflows/publish-npm.yml',
    head_sha: 'abc123', head_branch: TAG
  }.freeze

  def run_step(name, dir, env)
    step = WORKFLOW.fetch('jobs').fetch('publish').fetch('steps').find { |s| s['name'] == name }
    Open3.capture2e(env, 'bash', '-eo', 'pipefail', '-c', step.fetch('run'), chdir: dir).last.success?
  end

  def test_candidate_must_come_from_successful_matching_tag_run
    Dir.mktmpdir do |dir|
      gh = File.join(dir, 'gh')
      File.write(gh, "#!/bin/sh\ncat fixture.json\n")
      File.chmod(0o755, gh)
      env = { 'PATH' => "#{dir}:#{ENV.fetch('PATH')}", 'GITHUB_REF_NAME' => TAG,
              'GITHUB_SHA' => SOURCE[:head_sha], 'RUN_ID' => '123' }
      File.write(File.join(dir, 'fixture.json'), SOURCE.to_json)
      assert run_step('Verify candidate source', dir, env)
      SOURCE.each_key do |field|
        File.write(File.join(dir, 'fixture.json'), SOURCE.merge(field => 'different').to_json)
        refute run_step('Verify candidate source', dir, env), field.to_s
      end
    end
  end

  def test_only_verified_bytes_pass
    Dir.mktmpdir do |dir|
      Dir.mkdir(File.join(dir, 'candidate'))
      package = File.join(dir, 'candidate', "dsh-ai-soul-#{TAG[1..-1]}.tgz")
      File.write(package, 'tested candidate')
      env = { 'GITHUB_REF_NAME' => TAG, 'TESTED_SHA512' => Digest::SHA512.file(package).hexdigest }
      assert run_step('Verify tested tarball', dir, env)
      File.write(package, 'different candidate')
      refute run_step('Verify tested tarball', dir, env)
      refute run_step('Verify tested tarball', dir, env.merge('TESTED_SHA512' => ''))
    end
  end
end
