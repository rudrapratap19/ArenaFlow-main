import '../../../core/widgets/arena_ui.dart';
import '../../../sports/domain.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import '../../../data/models/organizer/organizer_application.dart';
import '../../../data/repositories/organizer/organizer_repository.dart';
import '../../../data/services/firebase/firebase_service.dart';
import '../../blocs/organizer/organizer_cubit.dart';
import '../../blocs/auth/auth_bloc.dart';

class OrganizerPage extends StatelessWidget {
  const OrganizerPage({super.key});
  @override
  Widget build(BuildContext context) {
    final session = context.read<AuthBloc>().state;
    if (session is! AuthAuthenticated || session.user.isOrganizer) {
      return const Scaffold(body: Center(child: CircularProgressIndicator()));
    }
    return BlocProvider(
      create: (context) => OrganizerCubit(
        OrganizerRepository(context.read<FirebaseService>(), session.user.uid),
      ),
      child: Scaffold(
        appBar: AppBar(title: const Text('Organizer access')),
        body: SafeArea(
          child: BlocBuilder<OrganizerCubit, OrganizerState>(
            builder: (context, state) {
              final cubit = context.read<OrganizerCubit>();
              final request = state.application;
              return ListView(
                padding: const EdgeInsets.all(20),
                children: [
                  if (state.busy || state.loading && state.error == null)
                    const LinearProgressIndicator(),
                  if (state.error != null)
                    Text(
                      state.error!,
                      style: TextStyle(
                        color: Theme.of(context).colorScheme.error,
                      ),
                    ),
                  if (state.loading)
                    TextButton(
                      onPressed: cubit.reload,
                      child: const Text('Reload application'),
                    ),
                  if (request != null) ...[
                    const ArenaHeading('Application status'),
                    Card(
                      child: Padding(
                        padding: const EdgeInsets.all(20),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              request.organization,
                              style: Theme.of(context).textTheme.titleLarge,
                            ),
                            const SizedBox(height: 8),
                            Text(
                              'Submitted ${MaterialLocalizations.of(context).formatMediumDate(request.submitted.toLocal())}',
                            ),
                            const Divider(height: 28),
                            Text(switch (request.status) {
                              ReviewStatus.pending => 'Pending review',
                              ReviewStatus.withdrawn => 'Application withdrawn',
                              ReviewStatus.approved =>
                                'Organizer access approved',
                              ReviewStatus.rejected => 'Application declined',
                              ReviewStatus.revoked =>
                                'Organizer access revoked',
                            }, style: Theme.of(context).textTheme.titleMedium),
                            if (request.reason != null) Text(request.reason!),
                            if (request.status == ReviewStatus.pending) ...[
                              const SizedBox(height: 4),
                              const Text(
                                'An operator reviews organizer applications outside the app.',
                              ),
                              TextButton(
                                onPressed: state.busy
                                    ? null
                                    : () async {
                                        final ok = await showDialog<bool>(
                                          context: context,
                                          builder: (c) => AlertDialog(
                                            title: const Text(
                                              'Withdraw application?',
                                            ),
                                            content: const Text(
                                              'Your pending organizer request will be closed. You can submit a new application later.',
                                            ),
                                            actions: [
                                              TextButton(
                                                onPressed: () =>
                                                    Navigator.pop(c, false),
                                                child: const Text(
                                                  'Keep pending',
                                                ),
                                              ),
                                              FilledButton(
                                                onPressed: () =>
                                                    Navigator.pop(c, true),
                                                child: const Text('Withdraw'),
                                              ),
                                            ],
                                          ),
                                        );
                                        if (ok == true) {
                                          await cubit.withdraw(request.id);
                                        }
                                      },
                                child: const Text('Withdraw application'),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ),
                    const SizedBox(height: 16),
                  ],
                  if (!state.loading && (request == null || request.canReapply))
                    _ApplicationForm(
                      name: session.user.name,
                      email: cubit.repository.email,
                      busy: state.busy,
                    ),
                ],
              );
            },
          ),
        ),
      ),
    );
  }
}

class _ApplicationForm extends StatefulWidget {
  final String name, email;
  final bool busy;
  const _ApplicationForm({
    required this.name,
    required this.email,
    required this.busy,
  });
  @override
  State<_ApplicationForm> createState() => _ApplicationFormState();
}

class _ApplicationFormState extends State<_ApplicationForm> {
  final form = GlobalKey<FormState>();
  String organization = '',
      city = '',
      experience = '',
      reason = '',
      category = 'Independent organizer';
  bool accepted = false;
  Widget field(String label, int min, int max, ValueChanged<String> save) =>
      Padding(
        padding: const EdgeInsets.only(top: 16),
        child: TextFormField(
          decoration: InputDecoration(
            labelText: label,
            border: const OutlineInputBorder(),
          ),
          maxLines: max > 100 ? 3 : 1,
          enabled: !widget.busy,
          validator: (v) => OrganizerForm.validate(v, min, max),
          onSaved: (value) => save(value ?? ''),
        ),
      );
  final sports = <String>{};
  @override
  Widget build(BuildContext context) => Form(
    key: form,
    child: Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        ArenaBanner(
          icon: Icons.badge_outlined,
          label: 'Organizer application',
          title: 'Host tournaments',
          detail: '${widget.name}\n${widget.email}',
        ),
        const ArenaHeading('Organization'),
        field('Club or organization', 2, 100, (v) => organization = v),
        field('City', 2, 80, (v) => city = v),
        const SizedBox(height: 16),
        DropdownButtonFormField<String>(
          initialValue: category,
          isExpanded: true,
          decoration: const InputDecoration(
            labelText: 'Organization type',
            border: OutlineInputBorder(),
          ),
          items: [
            for (final name in OrganizerForm.categories)
              DropdownMenuItem(value: name, child: Text(name)),
          ],
          onChanged: widget.busy ? null : (v) => category = v!,
        ),
        field(
          'Organizing experience (optional)',
          0,
          500,
          (v) => experience = v,
        ),
        field('Why apply? (20 to 500 characters)', 20, 500, (v) => reason = v),
        const ArenaHeading('Select sports to organize'),
        Wrap(
          spacing: 8,
          children: [
            for (final sport in Sport.values)
              FilterChip(
                label: Text(sport.label),
                selected: sports.contains(sport.name),
                onSelected: widget.busy
                    ? null
                    : (v) => setState(() {
                        if (v) {
                          sports.add(sport.name);
                        } else {
                          sports.remove(sport.name);
                        }
                      }),
              ),
          ],
        ),
        CheckboxListTile(
          contentPadding: EdgeInsets.zero,
          value: accepted,
          onChanged: widget.busy
              ? null
              : (v) => setState(() => accepted = v ?? false),
          title: const Text('I agree to the organizer terms'),
          subtitle: const Text(
            'I have permission to host these events. I will protect player data and publish accurate information. My organization name, sport and city will be public if approved.',
          ),
        ),
        FilledButton(
          onPressed: sports.isEmpty || !accepted || widget.busy
              ? null
              : () {
                  if (!form.currentState!.validate()) return;
                  form.currentState!.save();
                  context.read<OrganizerCubit>().submit(
                    OrganizerForm(
                      organization: organization,
                      city: city,
                      category: category,
                      requestedSports: sports,
                      experience: experience,
                      reason: reason,
                      accepted: accepted,
                    ),
                  );
                },
          child: const Text('Submit application'),
        ),
      ],
    ),
  );
}
