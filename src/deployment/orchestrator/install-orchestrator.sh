#!/bin/bash
#
# Standalone script to install the orchestrator (Serverless Logic / SonataFlow)
# on OpenShift.
#
# Usage: ./install-orchestrator.sh [namespace] | --install-logic-candidate
# Default namespace: orchestrator
#

set -e

LOWER_CASE_CLASS='[:lower:]'
UPPER_CASE_CLASS='[:upper:]'

# ---------------------------------------------------------------------------
# Logging
# ---------------------------------------------------------------------------
if [[ -t 1 ]] && [[ "${TERM:-}" != "dumb" ]]; then
  : "${LOG_NO_COLOR:=false}"
else
  : "${LOG_NO_COLOR:=true}"
fi
: "${LOG_LEVEL:=INFO}"

log::timestamp() {
  echo "$(date -u '+%Y-%m-%dT%H:%M:%SZ')"
  return 0
}
log::level_value() {
  local input="$1"
  local level
  level="$(echo "$input" | tr "$LOWER_CASE_CLASS" "$UPPER_CASE_CLASS")"
  case "${level}" in DEBUG) echo 0 ;; INFO) echo 1 ;; WARN|WARNING) echo 2 ;; ERROR|ERR) echo 3 ;; *) echo 1 ;; esac
  return 0;
}
log::should_log() {
  local input requested_level config_level
  input="$1"
  requested_level="$(echo "$input" | tr "$LOWER_CASE_CLASS" "$UPPER_CASE_CLASS")"
  config_level="$(echo "${LOG_LEVEL}" | tr "$LOWER_CASE_CLASS" "$UPPER_CASE_CLASS")"

  [[ "$(log::level_value "${requested_level}")" -ge "$(log::level_value "${config_level}")" ]]
  return $?
}
log::reset_code() { 
  [[ "${LOG_NO_COLOR}" == "true" ]] && printf '' || printf '\033[0m'
  return 0;
}
log::color_for_level() {
  [[ "${LOG_NO_COLOR}" == "true" ]] && { printf ''; return 0; }
  local level input
  input="$1"
  level="$(echo "$input" | tr "$LOWER_CASE_CLASS" "$UPPER_CASE_CLASS")"
  case "${level}" in
    DEBUG) printf '\033[36m' ;; INFO) printf '\033[34m' ;; WARN|WARNING) printf '\033[33m' ;;
    ERROR|ERR) printf '\033[31m' ;; SUCCESS) printf '\033[32m' ;; SECTION) printf '\033[35m\033[1m' ;;
    *) printf '\033[37m' ;;
  esac
}
log::icon_for_level() {
  local level input
  input="$1"
  level="$(echo "$input" | tr "$LOWER_CASE_CLASS" "$UPPER_CASE_CLASS")"
  case "${level}" in DEBUG) printf '🐞' ;; INFO) printf 'ℹ' ;; WARN|WARNING) printf '⚠' ;; ERROR|ERR) printf '❌' ;; SUCCESS) printf '✓' ;; *) printf '-' ;; esac
  return 0
}
log::emit_line() {
  local level="$1" icon="$2" line="$3" color reset timestamp
  log::should_log "${level}" || return 0
  timestamp="$(log::timestamp)"
  color="$(log::color_for_level "${level}")"
  reset="$(log::reset_code)"
  printf '%s[%s] %s %s%s\n' "${color}" "${timestamp}" "${icon}" "${line}" "${reset}" >&2
}
log::emit() {
  local level="$1"; shift
  local icon message; icon="$(log::icon_for_level "${level}")"; message="${*:-}"
  [[ -z "${message}" ]] && return 0
  while IFS= read -r line; do log::emit_line "${level}" "${icon}" "${line}"; done <<< "${message}"
}
log::debug() {
  log::emit "DEBUG" "$@"
  return 0
}
log::info() { 
  log::emit "INFO" "$@"
  return 0
}
log::warn() { 
  log::emit "WARN" "$@"
  return 0
}
log::error() {
  log::emit "ERROR" "$@"
  return 0
}
log::success() {
  log::emit "SUCCESS" "$@"
  return 0
}

# ---------------------------------------------------------------------------
# Operator subscription and status
# ---------------------------------------------------------------------------
install_subscription() {
  local name=$1 namespace=$2 channel=$3 package=$4 source_name=$5 source_namespace=$6 starting_csv=${7:-} approval=${8:-Automatic}
  local action=${9:-apply}
  local yaml
  yaml="apiVersion: operators.coreos.com/v1alpha1
kind: Subscription
metadata:
  name: $name
  namespace: $namespace
spec:
  channel: \"$channel\"
  installPlanApproval: $approval
  name: $package
  source: $source_name
  sourceNamespace: $source_namespace"
  if [[ -n "$starting_csv" ]]; then
    yaml+="
  startingCSV: $starting_csv"
  fi
  printf '%s\n' "$yaml" | oc "$action" -f -
}

catalog_diagnostic_state() {
  local state=""
  state=$(jq -r '
    .status.connectionState.lastObservedState
    | if . == "READY" or . == "CONNECTING" or . == "TRANSIENT_FAILURE" then . else "unknown" end
  ' <<<"${1:-}" 2>/dev/null) || state=unknown
  printf '%s\n' "${state:-unknown}"
}

subscription_diagnostic_summary() {
  local summary=""
  summary=$(jq -r '
    [.status.conditions[]?
      | select(.type == "CatalogSourcesUnhealthy" or .type == "InstallPlanPending" or .type == "InstallPlanFailed" or .type == "ResolutionFailed")
      | select(.status == "True" or .status == "False" or .status == "Unknown")
      | "\(.type)=\(.status)"]
    | if length == 0 then "no allowlisted conditions" else join(",") end
  ' <<<"${1:-}" 2>/dev/null) || summary='status unavailable'
  printf '%s\n' "${summary:-status unavailable}"
}

catalog_diagnostics() {
  local name="$1"
  local namespace=openshift-marketplace
  echo "CatalogSource diagnostics for ${namespace}/${name}:" >&2
  local catalog=""
  catalog=$(oc -n "${namespace}" get catalogsource "${name}" -o json 2>/dev/null || true)
  printf '  lastObservedState=%s\n' "$(catalog_diagnostic_state "${catalog}")" >&2
}

subscription_diagnostics() {
  local name="$1" namespace="$2"
  echo "Subscription diagnostics for ${namespace}/${name}:" >&2
  local subscription=""
  subscription=$(oc -n "${namespace}" get subscription "${name}" -o json 2>/dev/null || true)
  printf '  conditions=%s\n' "$(subscription_diagnostic_summary "${subscription}")" >&2
}

wait_for_catalogsource() {
  local name="$1"
  local namespace=openshift-marketplace
  local state
  for _ in $(seq 1 60); do
    local catalog=""
    catalog=$(oc -n "${namespace}" get catalogsource "${name}" -o json 2>/dev/null || true)
    state=$(catalog_diagnostic_state "${catalog}")
    [[ "${state}" == READY ]] && return 0
    echo "Waiting for CatalogSource ${namespace}/${name}: ${state}"
    sleep 10
  done
  echo "ERROR: CatalogSource ${namespace}/${name} did not become READY" >&2
  catalog_diagnostics "${name}"
  return 1
}

wait_for_subscription() {
  local name="$1"
  local namespace="$2"
  local expected_csv="${3:-}"
  local expected_digest="${4:-}"
  local csv csv_state
  for _ in $(seq 1 90); do
    csv=$(oc -n "${namespace}" get subscription "${name}" -o jsonpath='{.status.installedCSV}' 2>/dev/null || true)
    if [[ -n "${csv}" ]]; then
      if [[ -n "${expected_csv}" && "${csv}" != "${expected_csv}" ]]; then
        echo "Waiting for Subscription ${namespace}/${name}: expected CSV is not installed yet"
      elif csv_state=$(oc -n "${namespace}" get csv "${csv}" -o json 2>/dev/null) &&
        jq -e '.status.phase == "Succeeded"' <<< "${csv_state}" >/dev/null; then
        if [[ -n "${expected_digest}" ]] && ! jq -e --arg digest "${expected_digest}" '
          any(.spec.install.spec.deployments[]?.spec.template.spec.containers[]? | select(.name == "manager") | .image | strings;
            endswith("@" + $digest))' <<< "${csv_state}" >/dev/null; then
          echo "ERROR: installed CSV for ${namespace}/${name} does not contain the expected operator image digest" >&2
          return 1
        fi
        echo "Installed Subscription ${namespace}/${name}"
        return 0
      else
        echo "Waiting for Subscription ${namespace}/${name}: installed CSV is not Succeeded"
      fi
    else
      echo "Waiting for Subscription ${namespace}/${name}: no installed CSV"
    fi
    sleep 10
  done
  echo "ERROR: Subscription ${namespace}/${name} did not install expected Succeeded CSV ${expected_csv:-from the selected channel}" >&2
  subscription_diagnostics "${name}" "${namespace}"
  return 1
}

approve_initial_install_plan() {
  local name="$1"
  local namespace="$2"
  local expected_csv="$3"
  local plan installed plan_state
  for _ in $(seq 1 90); do
    installed=$(oc -n "${namespace}" get subscription "${name}" -o jsonpath='{.status.installedCSV}') || return 1
    if [[ -n "${installed}" ]]; then
      if [[ "${installed}" != "${expected_csv}" ]]; then
        echo "ERROR: refusing to replace installed CSV ${installed} with ${expected_csv}" >&2
        return 1
      fi
      return 0
    fi
    plan=$(oc -n "${namespace}" get subscription "${name}" -o jsonpath='{.status.installPlanRef.name}' 2>/dev/null || true)
    if [[ -n "${plan}" ]]; then
      if ! plan_state=$(oc -n "${namespace}" get installplan "${plan}" -o json 2>/dev/null) || ! jq -e \
        --arg csv "${expected_csv}" '
          (.spec.clusterServiceVersionNames // []) as $csvs
          | ($csvs | index($csv) != null)
           and all($csvs[]; . == $csv or startswith("serverless-operator.v"))
        ' <<< "${plan_state}" >/dev/null 2>&1; then
        echo "ERROR: refusing to approve InstallPlan ${namespace}/${plan}: expected ${expected_csv} and only optional Serverless CSVs" >&2
        return 1
      fi
      if jq -e '.spec.approved == true' <<< "${plan_state}" >/dev/null; then
        return 0
      fi
      if ! oc -n "${namespace}" patch installplan "${plan}" --type=merge -p '{"spec":{"approved":true}}' >/dev/null 2>&1; then
        echo "ERROR: failed to approve InstallPlan ${namespace}/${plan}" >&2
        return 1
      fi
      return 0
    fi
    sleep 10
  done
  echo "ERROR: no InstallPlan for ${namespace}/${name} with requested CSV ${expected_csv}; check catalog availability" >&2
  subscription_diagnostics "${name}" "${namespace}"
  return 1
}

# Reuse only matching subscriptions. Never retarget an existing installation.
ensure_candidate_subscription() {
  local package="$1" channel="$2" source="$3" csv="${4:-}" approval="${5:-Automatic}"
  local namespace=openshift-operators source_namespace=openshift-marketplace subscriptions matches subscription name
  wait_for_catalogsource "${source}" >&2 || return 1
  subscriptions=$(oc -n "${namespace}" get subscriptions -o json) || return 1
  matches=$(jq -ce --arg package "${package}" '.items | arrays | map(select(.spec.name == $package))' <<< "${subscriptions}") || return 1
  case "$(jq 'length' <<< "${matches}")" in
    0)
      name="${package}"
      install_subscription "${name}" "${namespace}" "${channel}" "${package}" "${source}" "${source_namespace}" "${csv}" "${approval}" create >/dev/null || return 1
      subscription=$(oc -n "${namespace}" get subscription "${name}" -o json) || return 1
      ;;
    1)
      subscription=$(jq -c '.[0]' <<< "${matches}") || return 1
      name=$(jq -er '.metadata.name | strings | select(length > 0)' <<< "${subscription}") || return 1
      ;;
    *)
      echo "ERROR: multiple Subscriptions for package ${package} in ${namespace}" >&2
      return 1
      ;;
  esac
  if ! jq -e --arg package "${package}" --arg channel "${channel}" --arg source "${source}" \
      --arg source_namespace "${source_namespace}" --arg csv "${csv}" --arg approval "${approval}" '
        .spec | .name == $package and .channel == $channel and .source == $source and
        .sourceNamespace == $source_namespace and (.startingCSV // "") == $csv and .installPlanApproval == $approval
      ' <<< "${subscription}" >/dev/null; then
    echo "ERROR: Subscription ${namespace}/${name} does not have the requested package, source, channel, starting CSV, or approval policy" >&2
    subscription_diagnostics "${name}" "${namespace}"
    return 1
  fi
  printf '%s\n' "${name}"
}

install_candidate_operators() {
  local source="${LOGIC_OPERATOR_SOURCE:-}" channel="${LOGIC_OPERATOR_CHANNEL:-stable}"
  local csv="${LOGIC_OPERATOR_STARTING_CSV:-}" digest="${LOGIC_OPERATOR_IMAGE_DIGEST:-}"
  local namespace=openshift-operators subscriptions legacy serverless_subscription logic_subscription
  if [[ ! "${source}" =~ ^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$ ||
        ! "${channel}" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ||
        ! "${csv}" =~ ^logic-operator\.v[A-Za-z0-9][A-Za-z0-9._-]*$ ||
        ( -n "${digest}" && ! "${digest}" =~ ^sha256:[0-9a-f]{64}$ ) ]]; then
    echo "ERROR: candidate setup requires a valid LOGIC_OPERATOR_SOURCE and LOGIC_OPERATOR_STARTING_CSV, and valid optional channel and image digest" >&2
    return 1
  fi
  subscriptions=$(oc -n "${namespace}" get subscriptions -o json) || return 1
  legacy=$(jq -er '.items | arrays | any(.[]; .spec.name == "logic-operator-rhel8" or .metadata.name == "logic-operator-rhel8") | tostring' \
    <<< "${subscriptions}") || return 1
  if [[ "${legacy}" == true ]]; then
    echo "ERROR: cannot install the Logic candidate alongside logic-operator-rhel8" >&2
    return 1
  fi
  serverless_subscription=$(ensure_candidate_subscription serverless-operator stable redhat-operators) || return 1
  wait_for_subscription "${serverless_subscription}" "${namespace}" || return 1
  logic_subscription=$(ensure_candidate_subscription logic-operator "${channel}" "${source}" "${csv}" Manual) || return 1
  approve_initial_install_plan "${logic_subscription}" "${namespace}" "${csv}" || return 1
  wait_for_subscription "${logic_subscription}" "${namespace}" "${csv}" "${digest}"
}

# Wait for an operator CSV to reach a status phase.
# Uses OLM label selector (operators.coreos.com/<package>.<namespace>) which is
# deterministic, unlike spec.displayName which varies across channels/versions.
wait_for_operator() {
  local timeout=${1:-300} namespace=$2 package=$3 expected_status=${4:-Succeeded}
  local label="operators.coreos.com/${package}.${namespace}"
  log::info "Waiting for operator '${package}' in '${namespace}' (label=${label}, timeout ${timeout}s, expected: ${expected_status})"
  timeout "${timeout}" bash -c "
    while true; do
      CURRENT_PHASE=\$(oc get csv -n '${namespace}' -l '${label}' -o jsonpath='{.items[0].status.phase}' 2>/dev/null)
      echo \"[wait_for_operator] Phase: \${CURRENT_PHASE}\" >&2
      [[ \"\${CURRENT_PHASE}\" == \"${expected_status}\" ]] && echo \"[wait_for_operator] Operator reached ${expected_status}\" >&2 && break
      sleep 10
    done
  " || { log::error "Operator '${package}' did not reach ${expected_status} in time."; return 1; }
}

install_serverless_logic_ocp_operator() {
  install_subscription logic-operator openshift-operators stable logic-operator redhat-operators openshift-marketplace
  return 0
}
waitfor_serverless_logic_ocp_operator() {
  wait_for_operator 500 openshift-operators logic-operator Succeeded
  return 0
}

install_serverless_ocp_operator() {
  install_subscription serverless-operator openshift-operators stable serverless-operator redhat-operators openshift-marketplace
  return 0
}
waitfor_serverless_ocp_operator() {
  wait_for_operator 300 openshift-operators serverless-operator Succeeded
  return 0
}

# ---------------------------------------------------------------------------
# Namespace
# ---------------------------------------------------------------------------
force_delete_namespace() {
  local project=$1 timeout_seconds=${2:-120} elapsed=0 sleep_interval=2
  log::warn "Force deleting namespace ${project}"
  oc get namespace "$project" -o json | jq '.spec = {"finalizers":[]}' | oc replace --raw "/api/v1/namespaces/$project/finalize" -f -
  while oc get namespace "$project" &>/dev/null; do
    [[ $elapsed -ge $timeout_seconds ]] && { log::warn "Timeout deleting ${project}"; return 1; }
    sleep $sleep_interval
    elapsed=$((elapsed + sleep_interval))
  done
  log::success "Namespace '${project}' deleted."
}

delete_namespace() {
  local project=$1
  if oc get namespace "$project" &>/dev/null; then
    log::warn "Deleting namespace ${project}..."
    oc delete namespace "$project" --grace-period=0 --force || true
    if oc get namespace "$project" -o jsonpath='{.status.phase}' 2>/dev/null | grep -q Terminating; then
      force_delete_namespace "$project"
    fi
  fi
  return 0
}

configure_namespace() {
  local project=$1
  if oc get namespace "$project" &>/dev/null; then
    log::info "Namespace ${project} already exists, reusing it."
  else
    log::info "Creating namespace: ${project}"
    oc create namespace "${project}" || { log::error "Failed to create namespace ${project}"; exit 1; }
  fi
  oc config set-context --current --namespace="${project}" || { log::error "Failed to set context"; exit 1; }
  log::info "Namespace ${project} is ready."
  return 0
}

# ---------------------------------------------------------------------------
# Deployment wait
# ---------------------------------------------------------------------------
wait_for_deployment() {
  local namespace=$1 resource_name=$2 timeout_minutes=${3:-5} check_interval=${4:-10}
  [[ -z "$namespace" || -z "$resource_name" ]] && { log::error "wait_for_deployment: namespace and resource_name required"; return 1; }
  local max_attempts=$((timeout_minutes * 60 / check_interval))
  log::info "Waiting for '$resource_name' in '$namespace' (timeout ${timeout_minutes}m)..."
  for ((i = 1; i <= max_attempts; i++)); do
    local pod_name
    pod_name=$(oc get pods -n "$namespace" 2>/dev/null | grep "$resource_name" | awk '{print $1}' | head -n 1)
    if [[ -n "$pod_name" ]]; then
      local is_ready
      is_ready=$(oc get pod "$pod_name" -n "$namespace" -o jsonpath='{.status.conditions[?(@.type=="Ready")].status}' 2>/dev/null)
      if [[ "$is_ready" == "True" ]] && oc get pod "$pod_name" -n "$namespace" 2>/dev/null | grep -q Running; then
        log::success "Pod '$pod_name' is ready"
        return 0
      fi
    fi
    sleep "$check_interval"
  done
  log::error "Timeout waiting for $resource_name"
  return 1
}

# ---------------------------------------------------------------------------
# PostgreSQL (simple deployment for orchestrator)
# ---------------------------------------------------------------------------
create_simple_postgres_deployment() {
  local namespace=$1 postgres_name="backstage-psql"
  if oc get deployment "$postgres_name" -n "$namespace" &>/dev/null; then
    log::info "PostgreSQL '$postgres_name' already exists"
    return 0
  fi
  log::info "Creating PostgreSQL '$postgres_name' in '$namespace'"
  oc create secret generic "${postgres_name}-secret" -n "$namespace" \
    --from-literal=POSTGRESQL_USER=postgres \
    --from-literal=POSTGRESQL_PASSWORD=postgres \
    --from-literal=POSTGRESQL_DATABASE=postgres \
    --from-literal=POSTGRES_USER=postgres \
    --from-literal=POSTGRES_PASSWORD=postgres \
    --from-literal=POSTGRES_DB=postgres \
    --dry-run=client -o yaml | oc apply -f - -n "$namespace" || true

  oc apply -f - -n "$namespace" << EOF
apiVersion: v1
kind: PersistentVolumeClaim
metadata:
  name: ${postgres_name}-pvc
  namespace: ${namespace}
spec:
  accessModes: [ReadWriteOnce]
  resources: { requests: { storage: 1Gi } }
EOF

  oc apply -f - -n "$namespace" << EOF
apiVersion: apps/v1
kind: StatefulSet
metadata:
  name: ${postgres_name}
  namespace: ${namespace}
spec:
  serviceName: ${postgres_name}
  replicas: 1
  selector: { matchLabels: { app: ${postgres_name} } }
  template:
    metadata: { labels: { app: ${postgres_name} } }
    spec:
      containers:
      - name: postgres
        image: registry.redhat.io/rhel9/postgresql-15:latest
        env:
        - name: POSTGRESQL_USER
          valueFrom: { secretKeyRef: { name: ${postgres_name}-secret, key: POSTGRESQL_USER } }
        - name: POSTGRESQL_PASSWORD
          valueFrom: { secretKeyRef: { name: ${postgres_name}-secret, key: POSTGRESQL_PASSWORD } }
        - name: POSTGRESQL_DATABASE
          valueFrom: { secretKeyRef: { name: ${postgres_name}-secret, key: POSTGRESQL_DATABASE } }
        ports: [ { containerPort: 5432, name: postgres } ]
        volumeMounts: [ { name: postgres-data, mountPath: /var/lib/pgsql/data } ]
        livenessProbe:
          exec: { command: [ /usr/libexec/check-container, --live ] }
          initialDelaySeconds: 120
          periodSeconds: 10
        readinessProbe:
          exec: { command: [ /usr/libexec/check-container ] }
          initialDelaySeconds: 5
          periodSeconds: 10
      volumes: [ { name: postgres-data, persistentVolumeClaim: { claimName: ${postgres_name}-pvc } } ]
EOF

  oc apply -f - -n "$namespace" << EOF
apiVersion: v1
kind: Service
metadata:
  name: ${postgres_name}
  namespace: ${namespace}
spec:
  selector: { app: ${postgres_name} }
  ports: [ { name: postgres, port: 5432, targetPort: 5432 } ]
  type: ClusterIP
EOF

  log::info "Waiting for PostgreSQL StatefulSet..."
  oc wait statefulset "$postgres_name" -n "$namespace" --for=jsonpath='{.status.readyReplicas}'=1 --timeout=300s || true
  sleep 5
  oc exec -n "$namespace" statefulset/"$postgres_name" -- psql -U postgres -c "CREATE DATABASE backstage_plugin_orchestrator;" 2>/dev/null || log::warn "Orchestrator DB may already exist"
  log::success "PostgreSQL deployment created."
}

# ---------------------------------------------------------------------------
# SonataFlow platform
# ---------------------------------------------------------------------------
create_sonataflow_platform() {
  local namespace=$1 postgres_secret_name=$2 postgres_service_name=$3
  if ! oc get crd sonataflowplatforms.sonataflow.org &>/dev/null && ! oc get crd sonataflowplatform.sonataflow.org &>/dev/null; then
    log::error "SonataFlowPlatform CRD not found. Install Serverless Logic Operator first."
    return 1
  fi
  if oc get sonataflowplatform sonataflow-platform -n "$namespace" &>/dev/null || oc get sfp sonataflow-platform -n "$namespace" &>/dev/null; then
    log::info "SonataFlowPlatform already exists"
    return 0
  fi
  log::info "Creating SonataFlowPlatform in '$namespace'"
  oc apply -f - -n "$namespace" << EOF
apiVersion: sonataflow.org/v1alpha08
kind: SonataFlowPlatform
metadata:
  name: sonataflow-platform
  namespace: ${namespace}
spec:
  services:
    dataIndex:
      persistence:
        postgresql:
          secretRef: { name: ${postgres_secret_name}, userKey: POSTGRES_USER, passwordKey: POSTGRES_PASSWORD }
          serviceRef: { name: ${postgres_service_name}, namespace: ${namespace}, port: 5432, databaseName: backstage_plugin_orchestrator }
    jobService:
      persistence:
        postgresql:
          secretRef: { name: ${postgres_secret_name}, userKey: POSTGRES_USER, passwordKey: POSTGRES_PASSWORD }
          serviceRef: { name: ${postgres_service_name}, namespace: ${namespace}, port: 5432, databaseName: backstage_plugin_orchestrator }
EOF
  local attempt=0 max_attempts=60
  while [[ $attempt -lt $max_attempts ]]; do
    if oc get deployment sonataflow-platform-data-index-service -n "$namespace" &>/dev/null && \
       oc get deployment sonataflow-platform-jobs-service -n "$namespace" &>/dev/null; then
      log::success "SonataFlowPlatform services created"
      wait_for_deployment "$namespace" sonataflow-platform-data-index-service 20 || true
      wait_for_deployment "$namespace" sonataflow-platform-jobs-service 20 || true
      log::success "SonataFlowPlatform ready."
      return 0
    fi
    attempt=$((attempt + 1))
    [[ $((attempt % 10)) -eq 0 ]] && log::info "Waiting for SonataFlowPlatform... ($attempt/$max_attempts)"
    sleep 5
  done
  log::warn "SonataFlowPlatform services did not appear in time."
}

# ---------------------------------------------------------------------------
# Orchestrator connection info
# ---------------------------------------------------------------------------
print_orchestrator_connection_info() {
  local namespace=$1
  local data_index_service="sonataflow-platform-data-index-service"
  local service_url="http://${data_index_service}.${namespace}.svc.cluster.local"
  log::info "=========================================="
  log::info "Orchestrator Plugin Connection Information"
  log::info "=========================================="
  log::info "Namespace: ${namespace}"
  log::info "Internal URL for Orchestrator Backend Plugin: ${service_url}"
  log::info "dynamic-plugins.yaml: pluginConfig.orchestrator.dataIndexService.url: ${service_url}"
  if oc get svc "${data_index_service}" -n "${namespace}" &>/dev/null; then
    local port; port=$(oc get svc "${data_index_service}" -n "${namespace}" -o jsonpath='{.spec.ports[0].port}' 2>/dev/null || echo "8080")
    log::info "Service: ${data_index_service}, port: ${port}"
  else
    log::warn "Service '${data_index_service}' not found yet."
  fi
  log::info "=========================================="
  return 0
}

# ---------------------------------------------------------------------------
# Wait for SonataFlow CRDs
# ---------------------------------------------------------------------------
wait_for_sonataflow_crds() {
  log::info "Waiting for SonataFlow CRDs..."
  local attempt=0 max_attempts=60
  while [[ $attempt -lt $max_attempts ]]; do
    if oc get crd sonataflows.sonataflow.org &>/dev/null; then
      log::success "SonataFlow CRD is available."
      return 0
    fi
    attempt=$((attempt + 1))
    [[ $((attempt % 6)) -eq 0 ]] && log::info "Waiting for sonataflows.sonataflow.org... ($attempt/$max_attempts)"
    sleep 5
  done
  log::error "Timed out waiting for SonataFlow CRD."
  return 1
}

# ---------------------------------------------------------------------------
# Deploy orchestrator workflows (operator path: git clone + helm greeting)
# Uses local yaml/ if present, otherwise clones repo.
# ---------------------------------------------------------------------------
deploy_orchestrator_workflows_operator() {
  local namespace=$1

  # PostgreSQL
  if ! oc get statefulset backstage-psql -n "$namespace" &>/dev/null && ! oc get deployment backstage-psql -n "$namespace" &>/dev/null; then
    log::info "Creating simple PostgreSQL deployment..."
    create_simple_postgres_deployment "$namespace"
  else
    log::info "PostgreSQL found, waiting for ready..."
    if oc get statefulset backstage-psql -n "$namespace" &>/dev/null; then
      oc wait statefulset backstage-psql -n "$namespace" --for=jsonpath='{.status.readyReplicas}'=1 --timeout=300s || true
    else
      wait_for_deployment "$namespace" backstage-psql 15 || true
    fi
  fi

  local psql_secret_name psql_svc_name
  psql_secret_name=$(oc get secrets -n "$namespace" -o name 2>/dev/null | grep "backstage-psql" | grep "secret" | head -1 | sed 's|secret\/||')
  psql_svc_name='backstage-psql'

  log::info "PostgreSQL secret: $psql_secret_name, service: $psql_svc_name"

  if ! oc get sonataflowplatform sonataflow-platform -n "$namespace" &>/dev/null && ! oc get sfp sonataflow-platform -n "$namespace" &>/dev/null; then
    create_sonataflow_platform "$namespace" "$psql_secret_name" "$psql_svc_name"
  else
    log::info "SonataFlowPlatform already exists"
    wait_for_deployment "$namespace" sonataflow-platform-data-index-service 20 || true
    wait_for_deployment "$namespace" sonataflow-platform-jobs-service 20 || true
  fi

  if ! oc get crd sonataflows.sonataflow.org &>/dev/null; then
    log::error "SonataFlow CRD not found."
    return 1
  fi
}

# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
main() {
  export NAME_SPACE="${1:-${NAME_SPACE:-orchestrator}}"
  log::info "Starting orchestrator deployment for namespace: ${NAME_SPACE}"

  if ! oc whoami &>/dev/null && ! kubectl cluster-info &>/dev/null; then
    log::error "Not logged into OpenShift/Kubernetes cluster"
    return 1
  fi

  if [[ -n "${LOGIC_OPERATOR_SOURCE:-}${LOGIC_OPERATOR_CHANNEL:-}${LOGIC_OPERATOR_STARTING_CSV:-}${LOGIC_OPERATOR_IMAGE_DIGEST:-}" ]]; then
    install_candidate_operators
  else
    log::info "Checking Serverless operators..."
    if ! oc get subscription serverless-operator -n openshift-operators &>/dev/null; then
      log::info "Installing OpenShift Serverless Operator..."
      install_serverless_ocp_operator
    else
      log::info "OpenShift Serverless Operator already installed"
    fi

    if oc get subscription logic-operator -n openshift-operators &>/dev/null || \
       oc get subscription logic-operator-rhel8 -n openshift-operators &>/dev/null; then
      log::info "OpenShift Serverless Logic Operator already installed"
    else
      log::info "Installing OpenShift Serverless Logic Operator..."
      install_serverless_logic_ocp_operator
    fi

    log::info "Waiting for operators to be ready..."
    waitfor_serverless_ocp_operator
    waitfor_serverless_logic_ocp_operator
  fi
  wait_for_sonataflow_crds

  configure_namespace "${NAME_SPACE}"
  log::info "Deploying orchestrator workflows..."
  deploy_orchestrator_workflows_operator "${NAME_SPACE}"
  print_orchestrator_connection_info "${NAME_SPACE}"

  log::success "Orchestrator deployment completed successfully!"
}

if [[ "${1:-}" == --install-logic-candidate ]]; then
  install_candidate_operators
else
  main "$@"
fi
